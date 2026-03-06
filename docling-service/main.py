import base64
import io
import logging
import tempfile
from pathlib import Path

import pdfplumber
from docling.document_converter import DocumentConverter
from docling.chunking import HierarchicalChunker
from docling.datamodel.document import PictureItem
from fastapi import FastAPI, UploadFile, File
from fastapi.responses import JSONResponse

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Docling PDF Conversion Service")

# Pre-initialise converter and chunker (expensive to create)
converter = DocumentConverter()
chunker = HierarchicalChunker()


def serialize_chunk(chunk, index: int) -> dict:
    """Convert a Docling chunk to a JSON-serialisable dict."""
    meta = chunk.meta

    # Build section path from heading trail
    section_path = []
    if hasattr(meta, "headings") and meta.headings:
        section_path = list(meta.headings)

    # Collect page numbers from chunk provenance
    page_numbers = []
    if hasattr(meta, "doc_items"):
        for item in meta.doc_items:
            if hasattr(item, "prov") and item.prov:
                for prov in item.prov:
                    pn = prov.page_no
                    if pn and pn not in page_numbers:
                        page_numbers.append(pn)
    page_numbers.sort()

    # Detect chunk type from content
    text = chunk.text
    chunk_type = "text"
    if "|" in text and "---" in text:
        chunk_type = "table"
    elif any(
        text.strip().startswith(f"{i}.") for i in range(1, 20)
    ):
        chunk_type = "procedure"

    return {
        "text": text,
        "sectionPath": section_path,
        "pageNumbers": page_numbers,
        "chunkType": chunk_type,
        "chunkIndex": index,
    }


def extract_images(doc) -> list[dict]:
    """Extract embedded images from the Docling document as base64."""
    images = []
    for element, _level in doc.iterate_items():
        if isinstance(element, PictureItem):
            try:
                image_data = element.get_image(doc)
                if image_data:
                    # image_data is a PIL Image
                    buf = io.BytesIO()
                    image_data.save(buf, format="PNG")
                    b64 = base64.b64encode(buf.getvalue()).decode()

                    page_no = None
                    if element.prov:
                        page_no = element.prov[0].page_no

                    caption = ""
                    if hasattr(element, "caption_text"):
                        caption = element.caption_text or ""
                    elif hasattr(element, "caption") and element.caption:
                        caption = str(element.caption)

                    images.append(
                        {
                            "pageIndex": page_no,
                            "data": b64,
                            "label": caption or "image",
                        }
                    )
            except Exception as e:
                logger.warning(f"Failed to extract image: {e}")
    return images


def extract_form_fields(pdf_bytes: bytes) -> list[dict]:
    """Extract AcroForm fields and values via pdfplumber."""
    form_fields = []
    try:
        with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
            for page_num, page in enumerate(pdf.pages):
                if not hasattr(page, "annots") or not page.annots:
                    continue
                for annot in page.annots:
                    annot_data = annot.get("data", annot) if isinstance(annot, dict) else annot
                    subtype = None
                    if isinstance(annot_data, dict):
                        subtype = annot_data.get("Subtype", "")
                    else:
                        subtype = getattr(annot_data, "Subtype", "")

                    if str(subtype) != "/Widget":
                        continue

                    field_name = ""
                    field_value = None
                    field_type = "text"

                    if isinstance(annot_data, dict):
                        field_name = annot_data.get("T", "") or ""
                        field_value = annot_data.get("V", None)
                        ft = annot_data.get("FT", "")
                    else:
                        field_name = getattr(annot_data, "T", "") or ""
                        field_value = getattr(annot_data, "V", None)
                        ft = getattr(annot_data, "FT", "")

                    # Decode bytes if needed
                    if isinstance(field_name, bytes):
                        field_name = field_name.decode("utf-8", errors="replace")
                    if isinstance(field_value, bytes):
                        field_value = field_value.decode("utf-8", errors="replace")

                    ft_str = str(ft)
                    if ft_str == "/Btn":
                        field_type = "checkbox"
                    elif ft_str == "/Ch":
                        field_type = "dropdown"
                    elif ft_str == "/Sig":
                        field_type = "signature"
                    else:
                        field_type = "text"

                    form_fields.append(
                        {
                            "name": str(field_name),
                            "type": field_type,
                            "value": str(field_value) if field_value else None,
                            "page": page_num + 1,
                        }
                    )
    except Exception as e:
        logger.warning(f"Form field extraction failed: {e}")
    return form_fields


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/convert")
async def convert(file: UploadFile = File(...)):
    """Convert a PDF to structured chunks, images, and form fields."""
    try:
        pdf_bytes = await file.read()
        logger.info(f"Received PDF: {file.filename} ({len(pdf_bytes)} bytes)")

        # Write to temp file (Docling needs a file path)
        with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
            tmp.write(pdf_bytes)
            tmp_path = tmp.name

        try:
            # 1. Convert with Docling
            logger.info("Starting Docling conversion...")
            result = converter.convert(tmp_path)
            doc = result.document
            logger.info("Docling conversion complete")

            # 2. Chunk with HierarchicalChunker
            logger.info("Chunking document...")
            chunks = list(chunker.chunk(doc))
            serialized_chunks = [
                serialize_chunk(c, i) for i, c in enumerate(chunks)
            ]
            logger.info(f"Created {len(serialized_chunks)} chunks")

            # 3. Extract images
            logger.info("Extracting images...")
            images = extract_images(doc)
            logger.info(f"Extracted {len(images)} images")

            # 4. Extract form fields
            logger.info("Extracting form fields...")
            form_fields = extract_form_fields(pdf_bytes)
            logger.info(f"Found {len(form_fields)} form fields")

            # 5. Full markdown for storage/display
            full_markdown = doc.export_to_markdown()

            # 6. Count pages
            page_count = 0
            for element, _level in doc.iterate_items():
                if hasattr(element, "prov") and element.prov:
                    for prov in element.prov:
                        if prov.page_no and prov.page_no > page_count:
                            page_count = prov.page_no

            return {
                "chunks": serialized_chunks,
                "images": images,
                "formFields": form_fields,
                "markdown": full_markdown,
                "pageCount": page_count,
            }
        finally:
            Path(tmp_path).unlink(missing_ok=True)

    except Exception as e:
        logger.error(f"Conversion failed: {e}", exc_info=True)
        return JSONResponse(
            status_code=500,
            content={"error": str(e)},
        )
