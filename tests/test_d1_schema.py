import sqlite3
from pathlib import Path
import pytest

SCHEMA = Path(__file__).resolve().parents[1] / 'worker-proof' / 'schema.sql'

def test_d1_schema_repeats_without_losing_data_and_enforces_constraints():
    db = sqlite3.connect(':memory:')
    schema = SCHEMA.read_text(encoding='utf-8')
    db.executescript(schema)
    db.execute("INSERT INTO sgl_jobs(id, owner_id, job_number) VALUES ('job-1', 'operator-1', '17654')")
    db.commit()
    db.executescript(schema)
    assert db.execute('SELECT job_number FROM sgl_jobs').fetchone() == ('17654',)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("UPDATE sgl_jobs SET review_json='invalid' WHERE id='job-1'")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("UPDATE sgl_jobs SET status='unknown' WHERE id='job-1'")
    values = ('file-1', 'job-1', 'inventory', 'inventory.xlsx', 3, 'a' * 64, 1)
    sql = 'INSERT INTO sgl_files(id, job_id, role, filename, size_bytes, sha256, part_count) VALUES (?,?,?,?,?,?,?)'
    db.execute(sql, values)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute(sql, ('orphan', 'missing', *values[2:]))
    db.execute("INSERT INTO sgl_file_parts VALUES ('file-1', 0, 'YWJj')")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO sgl_file_parts VALUES ('file-1', 0, 'YWJj')")
    assert db.execute('PRAGMA foreign_key_check').fetchall() == []
    db.close()


def test_cloud_account_schema_is_additive_and_constrains_roles():
    db = sqlite3.connect(':memory:')
    schema = SCHEMA.with_name('cloud-schema.sql').read_text(encoding='utf-8')
    db.executescript(schema)
    db.execute("INSERT INTO sgl_accounts VALUES ('admin','admin@example.test','Admin','synthetic-hash','admin','approved')")
    db.commit()
    db.executescript(schema)
    assert db.execute('SELECT id FROM sgl_accounts').fetchone() == ('admin',)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("UPDATE sgl_accounts SET role='superuser'")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("UPDATE sgl_accounts SET status='unknown'")
    db.close()
