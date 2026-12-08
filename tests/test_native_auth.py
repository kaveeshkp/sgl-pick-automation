import asyncio
import hashlib
import time

import httpx
from fastapi import FastAPI

from backend import native_auth as auth
from backend.auth import require_user_or_local_dev


def test_account_approval_session_lifecycle(tmp_path, monkeypatch):
    monkeypatch.setenv('SGL_AUTH_DB', str(tmp_path / 'accounts.db'))
    monkeypatch.setenv('SGL_AUTH_MODE', 'native')
    app = FastAPI()
    app.include_router(auth.router)

    @app.post('/protected')
    def protected(request: auth.Request):
        return {'id': require_user_or_local_dev(request).user_id}

    password = 'test'
    with auth.db() as conn:
        conn.execute('INSERT INTO accounts VALUES (?,?,?,?,?,?)',
                     ('admin', 'admin@example.test', 'Admin', auth.password_hash(password), 'admin', 'approved'))

    async def run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url='https://sgl.test', headers={'Origin':'https://sgl.test'}) as operator, httpx.AsyncClient(transport=transport, base_url='https://sgl.test', headers={'Origin':'https://sgl.test'}) as admin:
            assert (await operator.post('/protected')).status_code == 401
            bad = await operator.post('/api/auth/register', json={'email':'op@example.test','name':'Operator','password':password}, headers={'Origin':'https://evil.test'})
            assert bad.status_code == 403
            assert (await operator.post('/api/auth/register', json={'email':'op@example.test','name':'Operator','password':password})).status_code == 200
            assert (await operator.post('/api/auth/login', json={'email':'op@example.test','password':password})).status_code == 403
            login = await admin.post('/api/auth/login', json={'email':'admin@example.test','password':password})
            assert login.status_code == 200
            cookie = login.headers['set-cookie'].lower()
            assert 'httponly' in cookie and 'secure' in cookie and 'samesite=strict' in cookie
            admin.headers['X-CSRF-Token'] = login.json()['csrf']
            pending = next(u for u in (await admin.get('/api/auth/users')).json()['users'] if u['role']=='operator')
            target = '/api/auth/users/' + pending['id']
            assert (await admin.post(target, json={'status':'approved'})).status_code == 200
            login = await operator.post('/api/auth/login', json={'email':'op@example.test','password':password})
            assert login.status_code == 200
            assert (await operator.post('/protected')).status_code == 403
            operator.headers['X-CSRF-Token'] = login.json()['csrf']
            assert (await operator.post('/protected')).status_code == 200
            assert (await operator.get('/api/auth/users')).status_code == 403
            assert (await operator.post(target, json={'status':'approved'})).status_code == 403
            assert (await admin.post(target, json={'status':'disabled'})).status_code == 200
            assert (await operator.post('/protected')).status_code == 401
            assert (await admin.post(target, json={'status':'approved'})).status_code == 200
            login = await operator.post('/api/auth/login', json={'email':'op@example.test','password':password})
            operator.headers['X-CSRF-Token'] = login.json()['csrf']
            assert (await operator.post('/api/auth/logout', json={})).status_code == 200
            assert (await operator.get('/api/auth/me')).status_code == 401
            # Expired sessions are rejected without relying on the browser cookie expiry.
            login = await operator.post('/api/auth/login', json={'email':'op@example.test','password':password})
            with auth.db() as conn:
                conn.execute('UPDATE sessions SET expires=? WHERE user_id=?', (int(time.time())-1,pending['id']))
            assert (await operator.get('/api/auth/me')).status_code == 401
            # Password rotation revokes all existing sessions.
            login = await admin.post('/api/auth/password', json={'current_password':password,'new_password':password+' new'})
            assert login.status_code == 200
            assert (await admin.get('/api/auth/me')).status_code == 401
            with auth.db() as conn:
                assert not conn.execute('SELECT 1 FROM sessions WHERE user_id=?', ('admin',)).fetchone()
                assert conn.execute('SELECT password_hash FROM accounts WHERE id=?', ('admin',)).fetchone()[0] != password
    asyncio.run(run())


def test_login_rate_limit(tmp_path, monkeypatch):
    monkeypatch.setenv('SGL_AUTH_DB', str(tmp_path / 'accounts.db'))
    monkeypatch.setenv('SGL_AUTH_MODE', 'native')
    app = FastAPI(); app.include_router(auth.router)
    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='https://sgl.test', headers={'Origin':'https://sgl.test'}) as client:
            for _ in range(8):
                assert (await client.post('/api/auth/login',json={'email':'none@example.test','password':'no'})).status_code == 401
            assert (await client.post('/api/auth/login',json={'email':'none@example.test','password':'no'})).status_code == 429
    asyncio.run(run())
