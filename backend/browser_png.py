"""Lossless PNG QR images without native Pillow, for browser Python."""
from io import BytesIO
import struct
import zlib
import qrcode
from openpyxl.drawing.image import Image

class PNGImage(Image):
    def __init__(self,data):
        self.ref=BytesIO(data)
        self.width,self.height=struct.unpack('>II',data[16:24])
        self.format='png'
    def _data(self):return self.ref.getvalue()

def make_qr(value):
    qr=qrcode.QRCode(box_size=10,border=4)
    qr.add_data(value);qr.make(fit=True)
    matrix=qr.get_matrix();size=len(matrix)*10;rows=[]
    for row in matrix:
        pixels=b''.join((b'\x00' if bit else b'\xff')*10 for bit in row)
        rows.extend([b'\x00'+pixels]*10)
    def chunk(kind,data):
        return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data)&0xffffffff)
    data=(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',size,size,8,0,0,0,0))+
          chunk(b'IDAT',zlib.compress(b''.join(rows)))+chunk(b'IEND',b''))
    return PNGImage(data)
