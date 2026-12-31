import concurrent.futures, json, subprocess, time, pathlib
def sql(q):
    p=subprocess.run(['psql','-X','-A','-t','-v','ON_ERROR_STOP=1','-c',q],text=True,capture_output=True,check=True)
    return p.stdout.strip()
def vote(i,seat=20,abstain=False,kind='vote',room='999001',round=1):
    target='null' if seat is None else str(seat)
    out=sql(f"set role service_role; select public.ww_submit_day_vote_atomic('{room}','dummy-test-token-hash-{i}','{kind}',{target},{str(abstain).lower()},{round});")
    return json.loads(out.splitlines()[-1])
def expect_error(res,expected): assert res.get('error')==expected,(res,expected)
assert sql("select has_function_privilege('anon','public.ww_submit_day_vote_atomic(text,text,text,integer,boolean,integer)','execute')::int||','||has_function_privilege('authenticated','public.ww_submit_day_vote_atomic(text,text,text,integer,boolean,integer)','execute')::int||','||has_function_privilege('service_role','public.ww_submit_day_vote_atomic(text,text,text,integer,boolean,integer)','execute')::int")=='0,0,1'
expect_error(vote(99),'invalid_player_token')
expect_error(vote(1,room='999002'),'invalid_player_token')
expect_error(vote(21),'player_eliminated')
expect_error(vote(1,seat=1),'invalid_vote_target')
expect_error(vote(1,seat=21),'invalid_vote_target')
expect_error(vote(1,round=2),'not_voting_phase')
start=time.monotonic()
with concurrent.futures.ThreadPoolExecutor(max_workers=20) as pool:
    result=list(pool.map(lambda i: vote(i,seat=1 if i==20 else 20),range(1,21)))
assert all(v.get('submitted') and not v.get('updated') for v in result),result
assert len(set(v['version'] for v in result))==20
assert sum(bool(v.get('allVotesSubmitted')) for v in result)==1
print(f"ATOMIC_QA 20 simultaneous votes, 20 confirmations, no version conflicts in {time.monotonic()-start:.3f}s")
assert sql("select jsonb_array_length(engine_state->'actions')::text||','||version::text||','||(engine_state->>'untouched')||','||(host_state->>'other')||','||(public_state->>'public') from ww_rooms where room_code='999001'")=='21,20,123,preserve,preserve'
assert sql("select count(*) from ww_events where event_type='vote_submitted'")=='20'
assert sql("select (engine_state->'actions'=host_state->'actions')::int from ww_rooms where room_code='999001'")=='1'
assert vote(1,seat=2).get('updated')
v=vote(1,seat=None,abstain=True);assert v['updated'] and v['abstain'] and v['targetSeat'] is None
assert sql("select count(*) from ww_events where event_type='vote_changed'")=='2'
assert sql("select jsonb_array_length(engine_state->'actions') from ww_rooms where room_code='999001'")=='21'
sql("update ww_rooms set phase='runoff',engine_state=engine_state||jsonb_build_object('phase','runoff','round',2,'runoffCandidates',jsonb_build_array(1,2),'actions','[]'::jsonb) where room_code='999001'")
expect_error(vote(3,seat=20,kind='runoff_vote',round=2),'target_not_in_runoff')
expect_error(vote(3,seat=2,kind='vote',round=2),'not_voting_phase')
assert vote(3,seat=2,kind='runoff_vote',round=2)['submitted']
assert vote(3,seat=None,abstain=True,kind='runoff_vote',round=2)['updated']
sql("update ww_rooms set engine_state=engine_state||'{\"pendingDayDeath\":{\"reason\":\"test\"}}' where room_code='999001'")
assert vote(4,seat=2,kind='runoff_vote',round=2)=={'fallback':True}
sql("update ww_rooms set engine_state=jsonb_set(engine_state-'pendingDayDeath','{dayFlow,deadline}',to_jsonb(floor(extract(epoch from clock_timestamp())*1000)+1000)) where room_code='999001'")
locker=subprocess.Popen(['psql','-X','-v','ON_ERROR_STOP=1','-c',"begin; select id from ww_rooms where room_code='999001' for no key update; select pg_sleep(2); commit;"],stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
time.sleep(.2)
expect_error(vote(4,seat=2,kind='runoff_vote',round=2),'voting_closed')
assert locker.wait()==0
assert sql("select jsonb_array_length(engine_state->'actions') from ww_rooms where room_code='999001'")=='1'
print('ATOMIC_QA PASS: auth, target, round, change, abstain, runoff, pending-effect fallback, post-lock deadline, state/event consistency')
