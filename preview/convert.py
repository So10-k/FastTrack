"""Open exactly one document in a fresh LibreOffice profile and export a read-only rendition."""
from pathlib import Path
import subprocess
import sys
import time
import zipfile

import uno
from com.sun.star.beans import PropertyValue
from com.sun.star.document.MacroExecMode import NEVER_EXECUTE
from com.sun.star.document.UpdateDocMode import NO_UPDATE


def option(name, value):
    p = PropertyValue()
    p.Name = name
    p.Value = value
    return p


def validate(source):
    # LibreOffice also imports plain text and web pages under an Office extension.
    # Only hand the expected document containers to the importer.
    ext = source.suffix[1:]
    with source.open("rb") as stream:
        header = stream.read(16)
    if ext in {"doc", "xls", "ppt"}:
        if not header.startswith(bytes.fromhex("D0CF11E0A1B11AE1")):
            raise ValueError("Expected an Office compound file")
    elif ext == "rtf":
        if not header.lstrip().startswith(b"{\\rtf"):
            raise ValueError("Expected RTF")
    else:
        parts = {"docx": "word/document.xml", "xlsx": "xl/workbook.xml",
                 "pptx": "ppt/presentation.xml", "ods": "content.xml",
                 "odp": "content.xml", "odt": "content.xml"}
        with zipfile.ZipFile(source) as doc:
            doc.getinfo(parts[ext])
            if len(doc.filelist) > 20000 or sum(p.file_size for p in doc.filelist) > 256 * 1024**2:
                raise ValueError("Document exceeds preview budget")


def convert(source, pipe_name):
    validate(source)
    pipe = "pipe,name=" + pipe_name + ";urp;"
    profile = (source.parent / "profile").as_uri()
    office = subprocess.Popen([
        "/usr/bin/soffice", "-env:UserInstallation=" + profile, "--headless",
        "--invisible", "--norestore", "--nodefault", "--nofirststartwizard",
        "--accept=" + pipe + "StarOffice.ComponentContext",
    ])
    try:
        local = uno.getComponentContext()
        resolver = local.ServiceManager.createInstanceWithContext(
            "com.sun.star.bridge.UnoUrlResolver", local)
        for _ in range(120):
            try:
                context = resolver.resolve("uno:" + pipe + "StarOffice.ComponentContext")
                break
            except Exception:
                if office.poll() is not None:
                    raise
                time.sleep(0.08)
        else:
            raise RuntimeError("Office did not start")
        desktop = context.ServiceManager.createInstanceWithContext(
            "com.sun.star.frame.Desktop", context)
        document = desktop.loadComponentFromURL(source.as_uri(), "_blank", 0, (
            option("Hidden", True), option("Silent", True), option("ReadOnly", True),
            option("MacroExecutionMode", uno.Any("short", NEVER_EXECUTE)),
            option("UpdateDocMode", uno.Any("short", NO_UPDATE)),
        ))
        if not document:
            raise ValueError("Cannot read document")
        try:
            if document.supportsService("com.sun.star.sheet.SpreadsheetDocument"):
                exporter = "calc_pdf_Export"
                # Keep columns together and let long worksheets flow down pages.
                styles = document.StyleFamilies.getByName("PageStyles")
                for sheet in document.Sheets:
                    style = styles.getByName(sheet.PageStyle)
                    style.ScaleToPagesX = 1
                    style.ScaleToPagesY = 0
            elif document.supportsService("com.sun.star.presentation.PresentationDocument"):
                exporter = "impress_pdf_Export"
            elif document.supportsService("com.sun.star.text.TextDocument"):
                exporter = "writer_pdf_Export"
            else:
                raise ValueError("Unsupported document type")
            document.storeToURL((source.parent / "preview.pdf").as_uri(), (
                option("FilterName", exporter), option("Overwrite", False),
            ))
        finally:
            document.dispose()
            desktop.terminate()
    finally:
        try:
            office.wait(timeout=1)
        except subprocess.TimeoutExpired:
            office.terminate()
            office.wait(timeout=3)


if __name__ == "__main__":
    convert(Path(sys.argv[1]).resolve(), sys.argv[2])
