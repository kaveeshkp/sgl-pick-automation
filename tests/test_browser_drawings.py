from io import BytesIO

import pytest
from openpyxl import Workbook
from openpyxl.drawing.image import Image
from PIL import Image as PILImage

from backend.browser import check_retained_drawings


def workbook(sheet):
    image=BytesIO()
    PILImage.new('RGB',(2,2),'white').save(image,format='PNG')
    image.seek(0)
    book=Workbook()
    book.active.title=sheet
    book.active.add_image(Image(image),'A1')
    output=BytesIO()
    book.save(output)
    return output.getvalue()


def test_existing_summary_images_can_be_replaced():
    check_retained_drawings(workbook('Summary'))


def test_retained_sheet_images_require_server_processing():
    with pytest.raises(ValueError,match='Choose Python server'):
        check_retained_drawings(workbook('OutBound MASTER'))
