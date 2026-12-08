"""Prepare an offline cloud administrator seed; never reads the local account database.

Run from the workspace root using .venv/Scripts/python.exe.
The generated SQL contains a password hash and belongs in private backups, not Git.
"""
import getpass
import hashlib
from pathlib import Path
import re
import secrets
import uuid

email = input('Cloud administrator email: ').strip().lower()
name = input('Cloud administrator name: ').strip()
password = getpass.getpass('Cloud administrator password: ')
if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', email) or len(email)>254:
    raise SystemExit('Invalid email.')
if not name or len(name)>100 or not 1<=len(password)<=128:
    raise SystemExit('Name and non-empty password are required (password maximum: 128 characters).')
if password!=getpass.getpass('Confirm password: '):
    raise SystemExit('Passwords do not match.')
salt=secrets.token_hex(16)
digest=hashlib.scrypt(password.encode(),salt=bytes.fromhex(salt),n=32768,r=8,p=3,maxmem=64*1024*1024).hex()
hashed=f'scrypt:32768:8:3:{salt}:{digest}'
quote=lambda value: "'"+value.replace("'", "''")+"'"
values=','.join(map(quote,[str(uuid.uuid4()),email,name,hashed,'admin','approved']))
# One-statement, repeat-safe initial seed. Never updates or resets existing accounts.
sql=f"INSERT INTO sgl_accounts(id,email,name,password_hash,role,status) SELECT {values} WHERE NOT EXISTS (SELECT 1 FROM sgl_accounts WHERE role='admin');\n"
target=Path(__file__).resolve().parent/'private'/'cloud-admin.sql'
target.parent.mkdir(exist_ok=True)
target.write_text(sql,encoding='utf-8')
print('Prepared worker-proof/private/cloud-admin.sql. No database or cloud resource was changed.')
