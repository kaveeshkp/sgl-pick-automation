from io import BytesIO
import json
import pytest

from backend import ai
from tests.test_sales_order import make_workbook


def test_ai_disabled_does_not_make_network_request(monkeypatch):
    monkeypatch.delenv('SGL_AI_ENABLED',raising=False)
    monkeypatch.setattr(ai.urllib.request,'urlopen',lambda *a,**k:pytest.fail('network must not be called'))
    with pytest.raises(ai.AIUnavailable,match='not connected'):
        ai.suggest_files([{'file_id':'0'}],'test')


def test_profile_contains_headers_not_customer_rows():
    content=make_workbook({'Sheet2':[['Sales Order No','Customer Name','Item Code','Qty or Serial Number','Picked Location'],['PRIVATE-ORDER','PRIVATE CUSTOMER','PRIVATE ITEM',3,'PRIVATE LOCATION']]})
    profile=ai.workbook_profile(content,'request.xlsx','0')
    assert 'Customer Name' in profile['sheets'][0]['headers']
    assert 'PRIVATE' not in json.dumps(profile)


def test_stock_rejects_invented_or_ineligible_tuple(monkeypatch):
    monkeypatch.setattr(ai,'_call_model',lambda *args:({'tuple_key':'other','reason':'guess'},False))
    with pytest.raises(ai.AIUnavailable,match='unknown'):
        ai.suggest_stock('ITEM','normal',[{'tuple_key':'valid','attributes':['NA']*11,'eligible':True},{'tuple_key':'other','attributes':['NA']*11,'eligible':False}],'supplier NA','u')


def test_stock_can_abstain(monkeypatch):
    monkeypatch.setattr(ai,'_call_model',lambda *args:({'tuple_key':None,'reason':'Please confirm the supplier.'},False))
    result=ai.suggest_stock('ITEM','normal',[{'tuple_key':'valid','attributes':['NA']*11,'eligible':True}],'unsure','u')
    assert result['tuple_key'] is None


def test_files_reject_duplicate_or_invented_id(monkeypatch):
    monkeypatch.setattr(ai,'_call_model',lambda *args:({'files':[{'file_id':'wrong','role':'request'}]},False))
    with pytest.raises(ai.AIUnavailable):
        ai.suggest_files([{'file_id':'0'}],'u')


def test_provider_request_parsing_cache_and_sanitized_errors(monkeypatch):
    monkeypatch.setenv('SGL_AI_ENABLED','true')
    monkeypatch.setenv('CLOUDFLARE_ACCOUNT_ID','a'*32)
    monkeypatch.setenv('CLOUDFLARE_AI_TOKEN','SECRET_TEST_TOKEN')
    ai._cache.clear();ai._requests.clear()
    calls=[]
    class Response(BytesIO):
        pass
    def send(request,timeout):
        calls.append(request)
        assert timeout==25
        assert request.full_url.startswith('https://api.cloudflare.com/client/v4/accounts/')
        body=json.loads(request.data)
        assert body['max_tokens']==900 and not body['stream']
        return Response(json.dumps({'success':True,'result':{'response':'{"files":[{"file_id":"0","role":"request","reason":"request headers"}]}'}}).encode())
    monkeypatch.setattr(ai.urllib.request,'urlopen',send)
    profiles=[{'file_id':'0','filename':'request.xlsx','sheets':[]}]
    assert ai.suggest_files(profiles,'user')['cached'] is False
    assert ai.suggest_files(profiles,'user')['cached'] is True
    assert len(calls)==1
    def denied(*args,**kwargs):
        raise ai.urllib.error.HTTPError('https://example',403,'SECRET_TEST_TOKEN',{},None)
    monkeypatch.setattr(ai.urllib.request,'urlopen',denied)
    with pytest.raises(ai.AIUnavailable,match='permission') as error:
        ai.suggest_files(profiles,'another-user')
    assert 'SECRET_TEST_TOKEN' not in str(error.value)


def test_trial_limit_blocks_before_network(monkeypatch):
    monkeypatch.setenv('SGL_AI_ENABLED','true')
    monkeypatch.setenv('CLOUDFLARE_ACCOUNT_ID','a'*32)
    monkeypatch.setenv('CLOUDFLARE_AI_TOKEN','test')
    ai._cache.clear();ai._requests.clear()
    ai._requests['limited']=[ai.time.monotonic()]*20
    monkeypatch.setattr(ai.urllib.request,'urlopen',lambda *a,**k:pytest.fail('limit must stop call'))
    with pytest.raises(ai.AIUnavailable,match='limit'):
        ai._call_model('stock',{},'','limited')
