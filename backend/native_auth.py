"""First-party accounts for the same-origin Python application.

Local SQLite implementation; this is not the Cloudflare D1 adapter.
Bootstrap an administrator with: python -m backend.native_auth
"""
import getpass
import hashlib
import hmac
import os
from pathlib import Path
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

router = APIRouter(prefix='/api/auth')
COOKIE = 'sgl_session'
TTL = 8 * 3600


@contextmanager
def db():
    path = Path(os.environ.get('SGL_AUTH_DB', 'data/accounts.sqlite3'))
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.executescript('''
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','operator')),
      status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','disabled')));
    CREATE TABLE IF NOT EXISTS sessions (
      digest TEXT PRIMARY KEY, user_id TEXT NOT NULL, csrf TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS auth_attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
    ''')
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def enabled():
    if os.environ.get('SGL_AUTH_MODE') != 'native':
        raise HTTPException(404, 'Not found')


def password_hash(password, salt=None):
    if not 1 <= len(password) <= 128:
        raise HTTPException(422, 'Enter a non-empty password, up to 128 characters.')
    salt = salt or secrets.token_hex(16)
    digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**17,
                            r=8, p=1, maxmem=256*1024*1024).hex()
    return salt + ':' + digest


def password_matches(password, stored):
    salt, _ = stored.split(':')
    try:
        return hmac.compare_digest(password_hash(password, salt), stored)
    except HTTPException:
        return False


def public(user):
    return {k: user[k] for k in ('id', 'email', 'name', 'role', 'status')}


def origin_check(request):
    origin = request.headers.get('origin', '')
    allowed = {str(request.base_url).rstrip('/')}
    allowed.update(x.strip() for x in os.environ.get('FRONTEND_ALLOWED_ORIGINS', '').split(',') if x.strip())
    if origin not in allowed:
        raise HTTPException(403, 'Request origin is not permitted.')


def throttle(request, action, email=''):
    # Use the direct peer, never an untrusted X-Forwarded-For header.
    peer = request.client.host if request.client else 'unknown'
    keys = [action + ':ip:' + peer]
    if email:
        keys.append(action + ':email:' + email)
    now = int(time.time())
    with db() as conn:
        conn.execute('BEGIN IMMEDIATE')
        conn.execute('DELETE FROM auth_attempts WHERE expires <= ?', (now,))
        for key in keys:
            row = conn.execute('SELECT count FROM auth_attempts WHERE key=?', (key,)).fetchone()
            if row and row['count'] >= (30 if ':ip:' in key else 8):
                raise HTTPException(429, 'Too many attempts. Try again in 15 minutes.')
        for key in keys:
            conn.execute('INSERT INTO auth_attempts VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1', (key, now+900))


def current(request, *, csrf=True):
    enabled()
    token = request.cookies.get(COOKIE, '')
    digest = hashlib.sha256(token.encode()).hexdigest()
    with db() as conn:
        row = conn.execute('SELECT a.*, s.csrf FROM accounts a JOIN sessions s ON a.id=s.user_id WHERE s.digest=? AND s.expires>? AND a.status=\'approved\'', (digest, int(time.time()))).fetchone()
    if not row:
        raise HTTPException(401, 'Please sign in again.')
    if csrf and request.method not in ('GET', 'HEAD', 'OPTIONS'):
        origin_check(request)
        if not hmac.compare_digest(request.headers.get('x-csrf-token', ''), row['csrf']):
            raise HTTPException(403, 'Session verification failed. Refresh and try again.')
    return row


def admin(request):
    user = current(request)
    if user['role'] != 'admin':
        raise HTTPException(403, 'Administrator access is required.')
    return user


class Credentials(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)
    name: str = Field(default='', max_length=100)


def email_value(value):
    value = value.strip().lower()
    if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', value):
        raise HTTPException(422, 'Enter a valid email address.')
    return value


@router.post('/register')
def register(body: Credentials, request: Request):
    enabled(); origin_check(request)
    email = email_value(body.email)
    throttle(request, 'register', email)
    if not body.name.strip():
        raise HTTPException(422, 'Enter your name.')
    hashed = password_hash(body.password)
    with db() as conn:
        conn.execute('INSERT OR IGNORE INTO accounts VALUES (?,?,?,?,?,?)',
                     (secrets.token_hex(16), email, body.name.strip(), hashed, 'operator', 'pending'))
    return {'message': 'Request received. An administrator must approve your account before you can sign in.'}


@router.post('/login')
def login(body: Credentials, request: Request, response: Response):
    enabled(); origin_check(request)
    email = email_value(body.email)
    throttle(request, 'login', email)
    with db() as conn:
        user = conn.execute('SELECT * FROM accounts WHERE email=?', (email,)).fetchone()
    # Equal-cost password work even when the account does not exist.
    stored = user['password_hash'] if user else '00'*16 + ':' + '00'*64
    valid = password_matches(body.password, stored)
    if not user or not valid:
        raise HTTPException(401, 'Email or password is incorrect.')
    if user['status'] != 'approved':
        raise HTTPException(403, 'Your account is awaiting approval or access has been stopped. Contact your administrator.')
    token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    now = int(time.time())
    with db() as conn:
        conn.execute('DELETE FROM sessions WHERE expires<=?', (now,))
        old = request.cookies.get(COOKIE, '')
        conn.execute('DELETE FROM sessions WHERE digest=?', (hashlib.sha256(old.encode()).hexdigest(),))
        conn.execute('INSERT INTO sessions VALUES (?,?,?,?)', (hashlib.sha256(token.encode()).hexdigest(), user['id'], csrf, now+TTL))
    local_http = request.url.hostname in ('127.0.0.1', 'localhost') and request.url.scheme == 'http'
    response.set_cookie(COOKIE, token, httponly=True, secure=not local_http, samesite='strict', max_age=TTL, path='/')
    response.headers['Cache-Control'] = 'no-store'
    return {'user': public(user), 'csrf': csrf}


@router.get('/me')
def me(request: Request, response: Response):
    user = current(request)
    response.headers['Cache-Control'] = 'no-store'
    return {'user': public(user), 'csrf': user['csrf']}


@router.post('/logout')
def logout(request: Request, response: Response):
    current(request)
    with db() as conn:
        conn.execute('DELETE FROM sessions WHERE digest=?', (hashlib.sha256(request.cookies[COOKIE].encode()).hexdigest(),))
    response.delete_cookie(COOKIE, path='/')
    return {'ok': True}


@router.get('/users')
def users(request: Request):
    admin(request)
    with db() as conn:
        return {'users': [public(row) for row in conn.execute('SELECT * FROM accounts ORDER BY status, name')]}


class Decision(BaseModel):
    status: str


@router.post('/users/{user_id}')
def decide(user_id: str, body: Decision, request: Request):
    actor = admin(request)
    if body.status not in ('approved', 'rejected', 'disabled'):
        raise HTTPException(422, 'Choose approve, reject or disable.')
    with db() as conn:
        target = conn.execute('SELECT * FROM accounts WHERE id=?', (user_id,)).fetchone()
        if not target:
            raise HTTPException(404, 'Account not found.')
        if target['role'] == 'admin':
            raise HTTPException(403, 'Administrator accounts cannot be changed here.')
        conn.execute('UPDATE accounts SET status=? WHERE id=?', (body.status, user_id))
        conn.execute('DELETE FROM sessions WHERE user_id=?', (user_id,))
    return {'ok': True}


class PasswordChange(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: str = Field(min_length=1, max_length=128)


@router.post('/password')
def change_password(body: PasswordChange, request: Request, response: Response):
    user = current(request)
    throttle(request, 'password', user['email'])
    if not password_matches(body.current_password, user['password_hash']):
        raise HTTPException(401, 'Current password is incorrect.')
    hashed = password_hash(body.new_password)
    with db() as conn:
        conn.execute('UPDATE accounts SET password_hash=? WHERE id=?', (hashed, user['id']))
        conn.execute('DELETE FROM sessions WHERE user_id=?', (user['id'],))
    response.delete_cookie(COOKIE, path='/')
    return {'ok': True}


if __name__ == '__main__':
    import sys
    if '--reset-password' in sys.argv:
        email = email_value(input('Account email to reset: '))
        password = getpass.getpass('New password: ')
        if password != getpass.getpass('Confirm new password: '):
            raise SystemExit('Passwords do not match.')
        hashed = password_hash(password)
        with db() as conn:
            user = conn.execute('SELECT id FROM accounts WHERE email=?', (email,)).fetchone()
            if not user:
                raise SystemExit('Account not found. No changes made.')
            conn.execute('UPDATE accounts SET password_hash=? WHERE id=?', (hashed, user['id']))
            conn.execute('DELETE FROM sessions WHERE user_id=?', (user['id'],))
        print('Password reset; existing sessions revoked.')
        raise SystemExit(0)
    email = email_value(input('Administrator email: '))
    name = input('Administrator name: ').strip()
    password = getpass.getpass('Password: ')
    if password != getpass.getpass('Confirm password: '):
        raise SystemExit('Passwords do not match.')
    if not name:
        raise SystemExit('Name is required.')
    with db() as conn:
        conn.execute('BEGIN IMMEDIATE')
        if conn.execute("SELECT 1 FROM accounts WHERE role='admin'").fetchone():
            raise SystemExit('An administrator already exists. No changes made.')
        conn.execute('INSERT INTO accounts VALUES (?,?,?,?,?,?)',
                     (secrets.token_hex(16), email, name, password_hash(password), 'admin', 'approved'))
    print('Administrator created. You can now sign in.')
