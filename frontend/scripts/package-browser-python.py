"""Package pinned pure Python libraries; verify installed RECORD hashes first."""
from importlib.metadata import distribution
from pathlib import Path
import base64
import hashlib
import json
import sys
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

target=Path(sys.argv[1]);sources={};versions={}
for name,version,module in [('openpyxl','3.1.5','openpyxl'),('et_xmlfile','2.0.0','et_xmlfile'),('qrcode','8.2','qrcode')]:
    dist=distribution(name)
    if dist.version!=version:raise SystemExit(f'Install {name}=={version} before building the browser engine.')
    versions[name]=version
    for entry in dist.files or []:
        relative=str(entry).replace('\\','/')
        if not (relative.startswith(module+'/') or relative.startswith(f'{name}-{version}.dist-info/')):continue
        if '__pycache__/' in relative or relative.endswith('.pyc'):continue
        data=Path(dist.locate_file(entry)).read_bytes()
        if entry.hash:
            actual=base64.urlsafe_b64encode(hashlib.new(entry.hash.mode,data).digest()).decode().rstrip('=')
            if actual!=entry.hash.value:raise SystemExit(f'Installed package checksum mismatch: {relative}')
        sources[relative]=data
archive=target/'sgl-python-packages.zip'
with ZipFile(archive,'w',compression=ZIP_DEFLATED) as zip:
    for name,data in sorted(sources.items()):
        info=ZipInfo(name,date_time=(2020,1,1,0,0,0));info.compress_type=ZIP_DEFLATED
        zip.writestr(info,data)
digest=hashlib.sha256(archive.read_bytes()).hexdigest()
(target/'sgl-packages.json').write_text(json.dumps({'version':'314.0.8','pure':[{'file':archive.name,'sha256':digest}],'packages':versions}),encoding='utf-8')
print(f'Verified and packaged {len(sources)} library files (no application data).')
