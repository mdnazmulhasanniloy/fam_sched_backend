#!/usr/bin/env bash
set -eu

json_get() {
  python3 - "$1" "$2" <<'PY'
import json,sys
path,expr=sys.argv[1],sys.argv[2]
j=json.load(open(path))
# expr like success,message,data.role
cur=j
for part in expr.split('.'):
    if cur is None: break
    if isinstance(cur, dict):
        cur=cur.get(part)
    else:
        cur=None
        break
if isinstance(cur,(dict,list)):
    print(json.dumps(cur))
elif cur is None:
    print('')
else:
    print(cur)
PY
}

echo "=== image ==="
docker image ls 'nazmulhasn/any_day_app_backend'
docker inspect any_day_app_backend --format 'started={{.State.StartedAt}} image={{.Image}}'

echo "=== unauth probes (expect 401, not API Not Found) ==="
code=$(curl -s -o /tmp/probe_role.json -w '%{http_code}' -X PATCH https://api.anyday-app.com/api/v1/members/6ad9870a72f64234f63d5f60/role -H 'Content-Type: application/json' -d '{"role":"admin"}')
echo "role -> HTTP $code message=$(json_get /tmp/probe_role.json message)"
code=$(curl -s -o /tmp/probe_accept.json -w '%{http_code}' -X POST https://api.anyday-app.com/api/v1/auth/accept-invite -H 'Content-Type: application/json' -d '{}')
echo "accept -> HTTP $code message=$(json_get /tmp/probe_accept.json message)"
code=$(curl -s -o /tmp/probe_resend.json -w '%{http_code}' -X POST https://api.anyday-app.com/api/v1/events/000000000000000000000000/resend-invite -H 'Content-Type: application/json' -d '{}')
echo "resend -> HTTP $code message=$(json_get /tmp/probe_resend.json message)"

echo "=== mint owner token ==="
TOKEN=$(docker exec -i any_day_app_backend node <<'NODE'
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
(async () => {
  await mongoose.connect(process.env.DATABASE_URL, { family: 4 });
  const Member = mongoose.connection.collection('members');
  const User = mongoose.connection.collection('users');
  const membership = await Member.findOne({ _id: new mongoose.Types.ObjectId('6ad9870a72f64234f63d5f60') });
  if (!membership) throw new Error('membership not found');
  const owner = await User.findOne({ _id: membership.user });
  if (!owner) throw new Error('owner not found');
  process.stdout.write(jwt.sign({ userId: String(owner._id), role: owner.role }, process.env.JWT_ACCESS_SECRET, { expiresIn: '15m' }));
  await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
NODE
)
AUTH="Authorization: Bearer ${TOKEN}"

echo "=== demote to user first (for assignee 403 proof) ==="
curl -s -o /tmp/demote.json -w 'HTTP %{http_code}\n' -X PATCH https://api.anyday-app.com/api/v1/members/6ad9870a72f64234f63d5f60/role -H 'Content-Type: application/json' -H "$AUTH" -d '{"role":"user"}'
echo "demote success=$(json_get /tmp/demote.json success) role=$(json_get /tmp/demote.json data.role)"

curl -s "https://api.anyday-app.com/api/v1/members?page=1&limit=10" -H "$AUTH" -o /tmp/members.json
ASSIGNEE_ID=$(python3 - <<'PY'
import json
j=json.load(open('/tmp/members.json'))
rows=((j.get('data') or {}).get('data')) or []
hit=next((r for r in rows if str(r.get('_id'))=='6ad9870a72f64234f63d5f60'), None)
print(((hit or {}).get('member') or {}).get('_id') or '')
PY
)
python3 - <<'PY'
import json
j=json.load(open('/tmp/members.json'))
rows=((j.get('data') or {}).get('data')) or []
hit=next((r for r in rows if str(r.get('_id'))=='6ad9870a72f64234f63d5f60'), None)
member=(hit or {}).get('member') or {}
print(json.dumps({
  'success': j.get('success'),
  'found': bool(hit),
  'role': member.get('role'),
  'status': (hit or {}).get('status'),
  'needsPasswordChange': member.get('needsPasswordChange'),
  'assigneeId': member.get('_id'),
}))
PY

echo "=== all-day create ==="
TODAY=$(date +%F)
payload=$(python3 - <<PY
import json
print(json.dumps({
  "title": "All day verify",
  "startEvent": "$TODAY",
  "endEvent": "$TODAY",
  "isAllDay": True,
  "assignTo": "$ASSIGNEE_ID" or None,
  "includeInSchedule": [],
  "remainder1": {"value": 0, "unit": "m"},
  "remainder2": {"value": 0, "unit": "m"},
  "remainder3": {"value": 0, "unit": "m"},
  "recurring": "none",
  "note": "verify",
  "isAssignMe": False,
  "location": "",
  "timezone": "Asia/Dhaka",
}))
PY
)
# remove null assignTo if empty
payload=$(python3 -c 'import json,sys; d=json.load(sys.stdin); d={k:v for k,v in d.items() if v not in (None,"")}; print(json.dumps(d))' <<<"$payload")
code=$(curl -s -o /tmp/create_event.json -w '%{http_code}' -X POST https://api.anyday-app.com/api/v1/events -H 'Content-Type: application/json' -H "$AUTH" -d "$payload")
echo "HTTP $code"
python3 - <<'PY'
import json
j=json.load(open('/tmp/create_event.json'))
d=j.get('data') or {}
print(json.dumps({
  'success': j.get('success'),
  'message': j.get('message'),
  'id': d.get('_id'),
  'isAllDay': d.get('isAllDay'),
  'startEvent': d.get('startEvent'),
  'endEvent': d.get('endEvent'),
  'assignmentStatus': d.get('assignmentStatus'),
}))
open('/tmp/created_event_id.txt','w').write(str(d.get('_id') or ''))
PY
EVENT_ID=$(cat /tmp/created_event_id.txt)

if [ -n "$EVENT_ID" ]; then
  echo "=== all-day GET ==="
  curl -s "https://api.anyday-app.com/api/v1/events/$EVENT_ID" -H "$AUTH" -o /tmp/get_event.json
  python3 - <<'PY'
import json
j=json.load(open('/tmp/get_event.json'))
d=j.get('data') or {}
print(json.dumps({
  'success': j.get('success'),
  'id': d.get('_id'),
  'isAllDay': d.get('isAllDay'),
  'startEvent': d.get('startEvent'),
  'endEvent': d.get('endEvent'),
}))
PY
fi

echo "=== pending invite create ==="
INVITE_EMAIL="verify.pending.$(date +%s)@example.com"
code=$(curl -s -o /tmp/invite.json -w '%{http_code}' -X POST https://api.anyday-app.com/api/v1/members -H 'Content-Type: application/json' -H "$AUTH" -d "{\"name\":\"Verify Pending\",\"email\":\"$INVITE_EMAIL\",\"role\":\"user\"}")
echo "HTTP $code"
python3 - <<'PY'
import json
j=json.load(open('/tmp/invite.json'))
d=j.get('data') or {}
member=d.get('member') or {}
email=member.get('email') or ''
print(json.dumps({
  'success': j.get('success'),
  'message': j.get('message'),
  'membershipId': d.get('_id'),
  'status': d.get('status'),
  'memberRole': member.get('role'),
  'needsPasswordChange': member.get('needsPasswordChange'),
  'emailDomain': email.split('@')[-1] if '@' in email else None,
}))
PY

echo "=== assignee delete 403 ==="
if [ -n "$ASSIGNEE_ID" ] && [ -n "$EVENT_ID" ]; then
  ASSIGNEE_TOKEN=$(docker exec -i any_day_app_backend node <<NODE
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
(async () => {
  await mongoose.connect(process.env.DATABASE_URL, { family: 4 });
  const user = await mongoose.connection.collection('users').findOne({ _id: new mongoose.Types.ObjectId('$ASSIGNEE_ID') });
  if (!user) throw new Error('assignee missing');
  process.stdout.write(jwt.sign({ userId: String(user._id), role: user.role }, process.env.JWT_ACCESS_SECRET, { expiresIn: '10m' }));
  await mongoose.disconnect();
})().catch((e)=>{console.error(e.message); process.exit(1);});
NODE
)
  code=$(curl -s -o /tmp/assignee_del.json -w '%{http_code}' -X DELETE "https://api.anyday-app.com/api/v1/events/$EVENT_ID" -H "Authorization: Bearer $ASSIGNEE_TOKEN")
  echo "HTTP $code success=$(json_get /tmp/assignee_del.json success) message=$(json_get /tmp/assignee_del.json message)"
  curl -s -o /dev/null -X DELETE "https://api.anyday-app.com/api/v1/events/$EVENT_ID" -H "$AUTH" || true
fi

echo "=== promote PATCH ==="
code=$(curl -s -o /tmp/promote.json -w '%{http_code}' -X PATCH https://api.anyday-app.com/api/v1/members/6ad9870a72f64234f63d5f60/role -H 'Content-Type: application/json' -H "$AUTH" -d '{"role":"admin"}')
echo "HTTP $code success=$(json_get /tmp/promote.json success) message=$(json_get /tmp/promote.json message) role=$(json_get /tmp/promote.json data.role) status=$(json_get /tmp/promote.json data.status)"
curl -s "https://api.anyday-app.com/api/v1/members?page=1&limit=10" -H "$AUTH" -o /tmp/members_after.json
python3 - <<'PY'
import json
j=json.load(open('/tmp/members_after.json'))
rows=((j.get('data') or {}).get('data')) or []
hit=next((r for r in rows if str(r.get('_id'))=='6ad9870a72f64234f63d5f60'), None)
member=(hit or {}).get('member') or {}
print(json.dumps({
  'success': j.get('success'),
  'found': bool(hit),
  'role': member.get('role'),
  'status': (hit or {}).get('status'),
  'needsPasswordChange': member.get('needsPasswordChange'),
}))
PY

echo DONE
