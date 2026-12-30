"""One-time bounded read-only aggregates. Never emit log text or identifiers."""
from collections import Counter
from datetime import datetime,timedelta,timezone
import http.client, ipaddress, json, os, re, subprocess, sys
UTC=timezone.utc
WINS=tuple((s,datetime.fromisoformat(a+'+00:00'),datetime.fromisoformat(b+'+00:00')) for s,a,b in (
 ('postgres','2026-12-29T06:00:00','2026-12-29T07:00:00'),
 ('postgres','2026-12-29T09:00:00','2026-12-29T10:00:00'),
 ('postgres','2026-12-29T14:00:00','2026-12-29T15:00:00'),
 ('postgres','2026-12-29T16:00:00','2026-12-29T17:00:00')))
SERVICE=('postgres','minio','api','worker')
ERROR=re.compile(r'\b(error|exception|traceback|failed|fatal|panic)\b',re.I)
TIMEOUT=re.compile(r'\b(timeout|timed out|etimedout)\b',re.I)
HTTP_STATUS=re.compile(r'\b(?:status(?:Code|_code)?)[\s"\':=]+(4\d\d|5\d\d)\b',re.I)
GOOD_STATUS=re.compile(r'\b(?:status(?:Code|_code)?)[\s"\':=]+(2\d\d)\b',re.I)
PG_SEVERITY=re.compile(r'^(?:\d{4}-\d\d-\d\d\s+\d\d:\d\d:\d\d(?:\.\d+)?\s+(?:UTC|GMT|[+-]\d{2}(?::?\d{2})?)\s+(?:\[\d+\]\s+)?)?(ERROR|FATAL|PANIC):\s*(.*)$',re.I)
STATES={'23':'CONSTRAINT','40':'TRANSACTION_CONFLICT','08':'CONNECTION','53':'RESOURCE','54':'RESOURCE','55':'LOCK','28':'AUTH','42':'QUERY_OR_ACCESS','57':'OPERATOR_OR_TIMEOUT','XX':'INTERNAL','22':'DATA_FORMAT'}
PG_RULES=(('UNIQUE_CONSTRAINT',r'^duplicate key value violates unique constraint'),('FK_CONSTRAINT',r'^(?:insert or update|update or delete) on table .*violates foreign key constraint'),('NOT_NULL',r'^null value in column .* violates not-null constraint'),('CHECK_CONSTRAINT',r'^new row for relation .* violates check constraint'),('DEADLOCK',r'^deadlock detected'),('SERIALIZATION',r'^could not serialize access'),('LOCK',r'^(?:canceling statement due to lock timeout|could not obtain lock)'),('AUTH',r'^(?:password authentication failed|no pg_hba.conf entry|role .* does not exist)'),('QUERY_OR_ACCESS',r'^(?:permission denied|relation .* does not exist|column .* does not exist|syntax error)'),('DATA_FORMAT',r'^(?:invalid input syntax|value too long|numeric field overflow)'),('RESOURCE',r'^(?:could not extend file|no space left|out of memory|remaining connection slots|too many clients)'),('CONNECTION',r'^(?:could not receive data from client|connection .* lost|terminating connection due to administrator command)'),('OPERATOR_OR_TIMEOUT',r'^canceling statement due to statement timeout'),('TRANSACTION_ABORTED',r'^current transaction is aborted'),('QUERY_OR_ACCESS',r'^(?:function .* does not exist|operator does not exist|invalid reference to FROM-clause entry|missing FROM-clause entry|permission denied for|must be owner of|there is no unique or exclusion constraint matching|constraint .* does not exist|cannot drop .* because other objects depend on it|subquery must return only one column|more than one row returned by a subquery|there is no parameter|relation .* already exists|column .* already exists|invalid transaction termination|prepared statement .* (?:does not exist|already exists)|cached plan must not change result type|cannot execute .* in a read-only transaction|argument of .* must be|aggregate function calls cannot|for SELECT DISTINCT|query has no destination for result data)'),('DATA_FORMAT',r'^(?:invalid input value for enum|invalid byte sequence for encoding|date/time field value out of range|invalid datetime format|division by zero|integer out of range|invalid regular expression|malformed array literal|malformed record literal|invalid text representation|cannot cast type|cannot convert|operator is not unique)'),('LOCK',r'^(?:lock timeout|could not obtain lock on row)'),('REQUEST_ABORTED',r'^canceling statement due to user request'),('CONNECTION',r'^(?:unexpected EOF on client connection|could not send data to client|server closed the connection unexpectedly|connection reset by peer|terminating connection due to idle|could not connect to server)'),('INTERNAL',r'^(?:could not read block|could not write block|could not open file|could not read file|invalid page in block|missing chunk number|could not access status of transaction|unexpected data beyond EOF)'),('RESOURCE',r'^(?:could not write to file|could not create temporary file|could not resize shared memory segment|could not map anonymous shared memory|could not fork new process|temporary file size exceeds)'))
MINIO_RULES=(('NO_SUCH_OBJECT',r'^(?:NoSuchKey\b|NoSuchObject\b|The specified key does not exist\b|Object not found\b)'),('NO_SUCH_BUCKET',r'^(?:NoSuchBucket\b|The specified bucket does not exist\b|Bucket not found\b)'),('ACCESS_DENIED',r'^(?:AccessDenied\b|Access Denied\b|SignatureDoesNotMatch\b|InvalidAccessKeyId\b)'),('NETWORK',r'^(?:connection refused\b|connection reset\b|dial tcp\b|read tcp\b|write tcp\b|i/o timeout\b|context deadline exceeded\b|net/http:.*timeout)'),('RESOURCE',r'^(?:disk full\b|no space left\b|StorageFull\b|insufficient storage\b)'),('QUORUM',r'^(?:InsufficientReadQuorum\b|InsufficientWriteQuorum\b|Read quorum\b|Write quorum\b)'),('BACKEND_UNAVAILABLE',r'^(?:ServiceUnavailable\b|SlowDown\b|InternalError\b|server not initialized\b|drive not found\b)'),('REQUEST_ABORTED',r'^(?:context canceled\b|unexpected EOF\b|request canceled\b)'),('NETWORK',r'^(?:grid:.*(?:connection refused|connection reset|disconnect|unreachable|EOF|deadline exceeded)|Post .*?(?:connection refused|connection reset|i/o timeout|context deadline exceeded)|Get .*?(?:connection refused|connection reset|i/o timeout|context deadline exceeded)|Remote peer .* disconnected|Unable to connect to .*?(?:connection refused|connection reset|timeout))'),('RESOURCE',r'^(?:write .*?: no space left on device|disk path .* insufficient space|Unable to write .*?: no space left|Drive .* does not have enough space|drive .* full)'),('QUORUM',r'^(?:Unable to .*?insufficient (?:read|write) quorum|not enough online drives|Erasure .* quorum)'),('BACKEND_UNAVAILABLE',r'^(?:Unable to initialize backend|Unable to initialize storage|drive .* is offline|storage backend .* unavailable|storage resources are insufficient)'),('STORAGE_IO',r'^(?:Unable to (?:read|write) xl.meta|Input/output error|read .*?: input/output error|write .*?: input/output error|file access denied|disk access denied|file is corrupted)'),('NO_SUCH_OBJECT',r'^(?:The specified object does not exist|Object .* does not exist|Object .* not found)'),('REQUEST_INVALID',r'^object name invalid'),('NO_SUCH_BUCKET',r'^(?:Bucket .* does not exist|Bucket .* not found|The specified bucket does not exist)'))
STATUS_CODES={'RUNNING','STOPPED','STATE_UNAVAILABLE','READY','NOT_READY','READINESS_UNAVAILABLE','LOG_READ_OK','LOG_UNAVAILABLE','LOG_TRUNCATED','SKIP_SCOPE','CHECK_FAILED','ROWS_SCANNED','KEYWORD_ERROR_LINE','SEVERITY_ERROR_LINE','STRUCTURED_ERROR_LINE','KEYWORD_UNCLASSIFIED','UNKNOWN','HTTP_2XX','HTTP_4XX','HTTP_5XX','TIMEOUT','APP_GENERIC_ERROR','HISTORICAL_READY','TARGET_LINE_COUNT','KEYWORD_TIMEOUT_LINE','TIMEOUT_STATEMENT','TIMEOUT_LOCK','TIMEOUT_CONNECTION','TIMEOUT_IDLE','TIMEOUT_TRANSACTION','TIMEOUT_ERROR_OTHER','TIMEOUT_LOG','TIMEOUT_SQL_TEXT','TIMEOUT_DETAIL','TIMEOUT_UNCLASSIFIED','QUERY_PERMISSION','QUERY_RELATION_MISSING','QUERY_COLUMN_MISSING','QUERY_SYNTAX','QUERY_FUNCTION_OR_OPERATOR','QUERY_OTHER','STMT_SELECT','STMT_WITH','STMT_INSERT','STMT_UPDATE','STMT_DELETE','STMT_DDL','STMT_CONTROL','STMT_OTHER'} | set(STATES.values()) | {k for k,_ in PG_RULES+MINIO_RULES}

RELATION_ALLOWLIST=['account_deletion_requests', 'addon_groups', 'addons', 'admin_customer_crm', 'admin_customer_notes', 'admin_notice_reviews', 'admin_push_campaigns', 'apartments', 'api_idempotency', 'app_settings', 'app_users', 'area_package_adjustments', 'assignment_config', 'assignments', 'assistant_installation_tokens', 'assistant_installations', 'audit_logs', 'auth_otp_codes', 'banners', 'bonus_transactions', 'bot_area_events', 'bot_ordering_requests', 'catalog_addons', 'catalog_packages', 'chat_messages', 'chat_participants', 'chats', 'checklist_report_items', 'checklist_reports', 'checklist_template_items', 'checklist_templates', 'city_directory', 'cleaner_documents', 'cleaner_monthly_stats', 'cleaner_profiles', 'cleaner_status_history', 'cleaner_verification_drafts', 'cleaner_work_schedule_requests', 'cleaner_working_days', 'cleaner_zones', 'cleaners', 'cleaning_slots', 'closed_days', 'columns', 'complaints', 'connected_houses', 'content_pages', 'custom_package_drafts', 'custom_packages', 'customer_addresses', 'customer_package_periods', 'customer_packages', 'device_tokens', 'domly_schema_versions', 'files', 'gift_certificate_campaign_awards', 'gift_certificate_campaign_deliveries', 'gift_certificate_campaigns', 'gift_certificates', 'house_waitlist', 'kaspi_web_audit', 'kaspi_web_config', 'kaspi_web_operations', 'legacy_firestore_documents', 'meta_purchase_outbox', 'mobile_first_opens', 'moon_ai_outbox', 'moon_ai_payment_callbacks', 'moon_invoice_revocations', 'notification_deliveries', 'notification_push_acceptances', 'notification_push_attempts', 'notification_reads', 'notifications', 'order_addons', 'order_offers', 'order_status_history', 'order_team_members', 'orders', 'package_plans', 'payment_events', 'payments', 'payouts', 'pg_attribute', 'pg_class', 'pg_database', 'pg_indexes', 'pg_locks', 'pg_namespace', 'pg_settings', 'pg_stat_activity', 'pg_stat_statements', 'pg_stat_user_indexes', 'pg_stat_user_tables', 'pg_tables', 'photo_reports', 'preorders', 'promotion_redemptions', 'promotions', 'quality_check_requests', 'quality_events', 'refresh_sessions', 'reviews', 'scheduled_cleanings', 'service_address_requests', 'service_orders', 'service_zones', 'status_config', 'tables', 'team_photo_reports', 'tech_accounts', 'tech_audit', 'tech_audit_archives', 'tech_events', 'tech_files', 'tech_heartbeats', 'tech_login_attempts', 'tech_notifications', 'tech_problem_comments', 'tech_problems', 'tech_push_deliveries', 'tech_push_subscriptions', 'tech_rules', 'tech_sessions', 'training_videos', 'translations', 'user_packages', 'user_referrals', 'video_views']
RELATION_ALLOWLIST += ['cleaner_order_workloads']
STATUS_CODES |= {'REL_'+name.upper() for name in RELATION_ALLOWLIST} | {'REL_UNKNOWN','MISSING_RELATION_KNOWN','MISSING_RELATION_UNKNOWN','QUERY_CATALOG','QUERY_APP','QUERY_UNCLASSIFIED','QUERY_NO_FROM','QUERY_HEALTH_SELECT1','QUERY_SUBQUERY_FROM'}

FUNCTION_ALLOWLIST=['cleaning_end_at', 'current_setting', 'domly_address_change_guard', 'domly_address_key', 'domly_admin_schedule_exception_applies', 'domly_assert_service_address', 'domly_city_key', 'domly_cleaner_gap_allowed', 'domly_cleaner_gap_minutes', 'domly_cleaner_slot_allowed', 'domly_legacy_zone_guard', 'domly_location_in_service_zone', 'domly_normalize_address', 'domly_order_cleaner_area', 'domly_order_has_cleaner', 'domly_package_zone_guard', 'domly_payment_zone_guard', 'domly_polygon_contains', 'domly_quality_address_proof_guard', 'domly_quality_booking', 'domly_quality_transition', 'domly_queue_invoice_revocation', 'domly_reject_store_review_order_dispatch', 'domly_reject_store_review_participant', 'domly_reset_unpaid_window', 'domly_rural_service_location', 'domly_russian_address', 'domly_service_location_allowed', 'domly_service_order_zone_guard', 'domly_service_zones_enforced', 'domly_settle_invoice_revocation', 'domly_street_key', 'enqueue_quality_whatsapp', 'nextval', 'pg_advisory_lock', 'pg_advisory_unlock', 'pg_advisory_xact_lock', 'pg_sleep', 'pg_try_advisory_lock', 'pg_try_advisory_xact_lock', 'protect_tech_audit', 'setval', 'to_regclass']
STATUS_CODES |= {'FN_'+name.upper() for name in FUNCTION_ALLOWLIST}

STATUS_CODES |= {'LOCK_WAIT_LOG','LOCK_ACQUIRED_LOG','DURATION_LOG','CHECKPOINT_LOG'}

APP_USER_COLUMN_ALLOWLIST=['auth_version', 'bonus_balance', 'created_at', 'deleted_at', 'email', 'firebase_uid', 'full_name', 'gift_balance', 'id', 'is_phone_verified', 'language', 'last_login_at', 'numeric_id', 'password_change_required', 'password_hash', 'phone', 'rating', 'settings', 'store_review_only', 'updated_at']
STATUS_CODES |= {'COLUMN_APP_USERS_'+name.upper() for name in APP_USER_COLUMN_ALLOWLIST} | {'COLUMN_NOT_SOURCE_ALLOWLISTED'}

def iso(x):return x.isoformat()
def split(line):
 t,sep,body=line.partition(' ')
 if not sep:return None,''
 try:
  dt=datetime.fromisoformat(t.replace('Z','+00:00'))
  return (dt.astimezone(UTC),body) if dt.tzinfo else (None,'')
 except (ValueError,OverflowError):return None,''

def known(s,rules):
 for key,p in rules:
  if re.search(p,s,re.I):return key
 return 'UNKNOWN'

def pg(body):
 m=PG_SEVERITY.match(body)
 if not m:return None
 payload=m.group(2)
 # SQLSTATE when explicit verbose format or labeled code appears; never emit the code itself.
 state=re.match(r'^([0-9A-Z]{5}):\s',payload)
 if state:
  return STATES.get(state[1][:2],'UNKNOWN')
 return known(payload,PG_RULES)

def pg_query_subtype(body):
 m=PG_SEVERITY.match(body)
 if not m:return 'QUERY_OTHER'
 payload=re.sub(r'^[0-9A-Z]{5}:\s+','',m[2])
 for key,pat in (
  ('QUERY_PERMISSION',r'^permission denied|^must be owner of'),
  ('QUERY_RELATION_MISSING',r'^relation .* does not exist'),
  ('QUERY_COLUMN_MISSING',r'^column .* does not exist'),
  ('QUERY_SYNTAX',r'^syntax error'),
  ('QUERY_FUNCTION_OR_OPERATOR',r'^(?:function .* does not exist|operator does not exist)')):
  if re.search(pat,payload,re.I):return key
 return 'QUERY_OTHER'

PG_WITH_PID=re.compile(r'^\d{4}-\d\d-\d\d\s+\d\d:\d\d:\d\d(?:\.\d+)?\s+(?:UTC|GMT|[+-]\d{2}(?::?\d{2})?)\s+\[(\d+)\]\s+(ERROR|FATAL|PANIC|STATEMENT):\s*(.*)$',re.I)
def pg_op(line,start,end,counts,pending):
 # Only correlate same PID within 2 seconds in memory; never emit PID or SQL.
 stamp,body=split(line)
 if stamp is None or not start<=stamp<end:return
 for key in list(pending):
  if (stamp-pending[key]).total_seconds()>2:del pending[key]
 m=PG_WITH_PID.match(body)
 if not m:return
 pid,severity,payload=m.groups()
 if severity.upper()=='STATEMENT':
  previous=pending.pop(pid,None)
  if previous is None or not 0<=(stamp-previous).total_seconds()<=2:return
  first=re.match(r'^\s*([A-Za-z]+)\b',payload)
  token=first[1].upper() if first else ''
  category='STMT_'+token if token in {'SELECT','WITH','INSERT','UPDATE','DELETE'} else 'STMT_DDL' if token in {'CREATE','ALTER','DROP','TRUNCATE'} else 'STMT_CONTROL' if token in {'SET','BEGIN','COMMIT','ROLLBACK','SHOW'} else 'STMT_OTHER'
  minute=iso(previous.replace(microsecond=0))
  counts[minute,category,'postgres']+=1
  if category=='STMT_SELECT':
   # Only leading FROM identifier with exact source-derived allowlist; raw SQL stays in memory.
   match=re.search(r'\bFROM\s+(?:(pg_catalog|information_schema|public)\.)?"?([a-z_][a-z0-9_]*)"?\b',payload,re.I)
   namespace=match[1].lower() if match and match[1] else ''
   relation=match[2].lower() if match else ''
   if relation in RELATION_ALLOWLIST:
    counts[minute,'REL_'+relation.upper(),'postgres']+=1
    counts[minute,'QUERY_CATALOG' if namespace in {'pg_catalog','information_schema'} or relation.startswith('pg_') else 'QUERY_APP','postgres']+=1
   else:
    counts[minute,'QUERY_UNCLASSIFIED','postgres']+=1
    if re.fullmatch(r'\s*SELECT\s+1\s*;?\s*',payload,re.I):counts[minute,'QUERY_HEALTH_SELECT1','postgres']+=1
    elif not re.search(r'\bFROM\b',payload,re.I):
     counts[minute,'QUERY_NO_FROM','postgres']+=1
     fn=re.match(r'^\s*SELECT\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(',payload,re.I)
     if fn and fn[1].lower() in FUNCTION_ALLOWLIST:counts[minute,'FN_'+fn[1].upper(),'postgres']+=1
    elif re.search(r'\bFROM\s*\(',payload,re.I):counts[minute,'QUERY_SUBQUERY_FROM','postgres']+=1
 elif pg(body) is not None:
  pending.pop(pid,None)
  if pg_timeout(body)=='TIMEOUT_STATEMENT' or pg(body)=='QUERY_OR_ACCESS':
   if len(pending)<100:pending[pid]=stamp

def pg_timeout(body):
 # Classify only anchored PostgreSQL log record severity. Text labels outside
 # diagnostic severity are NOT proof of a timed-out database operation.
 m=PG_SEVERITY.match(body)
 if m:
  payload=m.group(2)
  payload=re.sub(r'^[0-9A-Z]{5}:\s+','',payload)
  for key,pattern in (
   ('TIMEOUT_STATEMENT',r'^canceling statement due to statement timeout'),
   ('TIMEOUT_LOCK',r'^canceling statement due to lock timeout'),
   ('TIMEOUT_IDLE',r'^terminating connection due to idle(?:-in-transaction| session)? timeout'),
   ('TIMEOUT_TRANSACTION',r'^terminating connection due to transaction timeout'),
   ('TIMEOUT_CONNECTION',r'^(?:could not receive data from client|could not send data to client|connection .*|could not connect to server).*timed out')):
   if re.search(pattern,payload,re.I):return key
  return 'TIMEOUT_ERROR_OTHER'
 m=re.match(r'^(?:\d{4}-\d\d-\d\d\s+\d\d:\d\d:\d\d(?:\.\d+)?\s+(?:UTC|GMT|[+-]\d{2}(?::?\d{2})?)\s+(?:\[\d+\]\s+)?)?(LOG|STATEMENT|DETAIL|HINT|CONTEXT|WARNING|NOTICE):\s*(.*)$',body,re.I)
 if m:
  severity=m[1].upper()
  if severity=='STATEMENT':return 'TIMEOUT_SQL_TEXT'
  if severity in {'DETAIL','HINT','CONTEXT'}:return 'TIMEOUT_DETAIL'
  return 'TIMEOUT_LOG'
 return 'TIMEOUT_UNCLASSIFIED'

def minio(body):
 m=re.match(r'^\s*(?:ERROR|Error):\s*(.*)$',body,re.I)
 if m:return known(m[1],MINIO_RULES)
 # MinIO logger may use a JSON event. Never emit fields other than enum label.
 if body.lstrip().startswith('{'):
  try:
   event=json.loads(body)
   if type(event) is dict and str(event.get('level','')).lower() in {'error','fatal','panic'}:
    value=event.get('error',event.get('message',event.get('msg','')))
    if type(value) is str:return known(value,MINIO_RULES)
    if type(value) is dict and type(value.get('code')) is str:return known(value['code'],MINIO_RULES)
    return 'UNKNOWN'
  except (ValueError,TypeError):pass
 return None

def classify(service,line,start,end,counts,storage):
 stamp,body=split(line)
 if stamp is None or not start<=stamp<end:return
 m=stamp.replace(microsecond=0)
 counts[iso(start),'ROWS_SCANNED',service]+=1
 if storage:
  # Reproduce original generic classification, then discriminate actual severity/event lines.
  keyword=bool(ERROR.search(body) and not TIMEOUT.search(body) and not HTTP_STATUS.search(body))
  if keyword:counts[iso(m),'KEYWORD_ERROR_LINE',service]+=1
  if service=='postgres' and TIMEOUT.search(body):
   counts[iso(m),'KEYWORD_TIMEOUT_LINE',service]+=1
   counts[iso(m),pg_timeout(body),service]+=1
  classification=pg(body) if service=='postgres' else minio(body)
  if classification is not None:
   marker='SEVERITY_ERROR_LINE' if service=='postgres' else 'STRUCTURED_ERROR_LINE'
   counts[iso(m),marker,service]+=1
   counts[iso(m),classification,service]+=1
   if service=='postgres' and classification=='QUERY_OR_ACCESS':
    subtype=pg_query_subtype(body);counts[iso(m),subtype,service]+=1
    if subtype=='QUERY_COLUMN_MISSING':
     severity=PG_SEVERITY.match(body)
     payload=re.sub(r'^[0-9A-Z]{5}:\s+','',severity[2]) if severity else ''
     missing=re.match(r'^column (?:(?:"?[a-z_][a-z0-9_]*"?\.)?)"?([a-z_][a-z0-9_]*)"? does not exist',payload,re.I)
     column=missing[1].lower() if missing else ''
     counts[iso(m),'COLUMN_APP_USERS_'+column.upper() if column in APP_USER_COLUMN_ALLOWLIST else 'COLUMN_NOT_SOURCE_ALLOWLISTED',service]+=1
    if subtype=='QUERY_RELATION_MISSING':
     severity=PG_SEVERITY.match(body)
     payload=re.sub(r'^[0-9A-Z]{5}:\s+','',severity[2]) if severity else ''
     relation=re.match(r'^relation "(?:public\.)?([a-z_][a-z0-9_]*)" does not exist',payload,re.I)
     known_relation=relation[1].lower() if relation and relation[1].lower() in RELATION_ALLOWLIST else None
     counts[iso(m),'MISSING_RELATION_KNOWN' if known_relation else 'MISSING_RELATION_UNKNOWN',service]+=1
     if known_relation:counts[iso(m),'REL_'+known_relation.upper(),service]+=1
  elif keyword:counts[iso(m),'KEYWORD_UNCLASSIFIED',service]+=1
  if service=='postgres':
   # Only explicit PostgreSQL diagnostic line signatures. A lack of these
   # records does not establish that no lock wait/slow query occurred.
   prefix=r'^(?:\d{4}-\d\d-\d\d\s+\d\d:\d\d:\d\d(?:\.\d+)?\s+(?:UTC|GMT|[+-]\d{2}(?::?\d{2})?)\s+(?:\[\d+\]\s+)?)?LOG:\s*'
   for key,pattern in (
    ('LOCK_WAIT_LOG',r'process \d+ still waiting for .* after [0-9.]+ ms'),
    ('LOCK_ACQUIRED_LOG',r'process \d+ acquired .* after [0-9.]+ ms'),
    ('DURATION_LOG',r'duration: [0-9.]+ ms'),
    ('CHECKPOINT_LOG',r'checkpoint complete:')):
    if re.match(prefix+pattern,body,re.I):counts[iso(m),key,service]+=1
  if service=='postgres' and re.search(r'\bLOG:\s+database system is ready to accept connections\s*$',body,re.I):
   counts[iso(m),'HISTORICAL_READY',service]+=1
 else:
  if TIMEOUT.search(body):c='TIMEOUT'
  elif HTTP_STATUS.search(body):c='HTTP_'+HTTP_STATUS.search(body)[1][0]+'XX'
  elif ERROR.search(body):c='APP_GENERIC_ERROR'
  elif GOOD_STATUS.search(body):c='HTTP_2XX'
  else:return
  counts[iso(m),c,service]+=1

def cmd(args,seconds=8):return subprocess.run(args,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,errors='replace',timeout=seconds)

def logs(ids,service,start,end,counts,storage):
 counts.setdefault((iso(start),'ROWS_SCANNED',service),0)
 for cid in ids:
  # Only a fixed window, time cap, line cap. stderr separate, raw payload never leaves process.
  proc=subprocess.Popen(['timeout','20s','docker','logs','--timestamps','--since',iso(start),'--until',iso(end),cid],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,errors='replace')
  seen=0;truncated=False;pending={}
  with proc:
   for line in proc.stdout:
    seen+=len(line)
    if seen>8*1024*1024:
     truncated=True;proc.kill();break
    classify(service,line,start,end,counts,storage)
    if storage and service=='postgres':pg_op(line,start,end,counts,pending)
   proc.stdout.close();rc=proc.wait()
  counts[iso(start),'LOG_TRUNCATED' if truncated else 'LOG_READ_OK' if rc==0 else 'LOG_UNAVAILABLE',service]+=1

def current(ids,service,counts,now):
 for cid in ids:
  r=cmd(['docker','inspect','--type','container','--format','{{.State.Running}}',cid]);s={'true':'RUNNING','false':'STOPPED'}.get(r.stdout.strip(),'STATE_UNAVAILABLE')
  counts[now,s,service]+=1
  if service=='postgres':
   r=cmd(['docker','inspect','--type','container','--format','{{if .State.Health}}{{.State.Health.Status}}{{end}}',cid]);s={'healthy':'READY','unhealthy':'NOT_READY','starting':'NOT_READY'}.get(r.stdout.strip(),'READINESS_UNAVAILABLE')
   counts[now,s,service]+=1
  elif service=='minio':
   r=cmd(['docker','inspect','--type','container','--format','{{range .NetworkSettings.Networks}}{{println .IPAddress}}{{end}}',cid]);ready=False;answered=False
   for ip in r.stdout.split():
    try:
     addr=ipaddress.ip_address(ip)
     if not isinstance(addr,ipaddress.IPv4Address) or not addr.is_private or addr.is_loopback or addr.is_link_local:continue
     conn=http.client.HTTPConnection(str(addr),9000,timeout=3)
     try:
      conn.request('GET','/minio/health/ready');resp=conn.getresponse();answered=True;ready|=resp.status==200
     finally:conn.close()
    except (ValueError,OSError,http.client.HTTPException):pass
   counts[now,'READY' if ready else 'NOT_READY' if answered else 'READINESS_UNAVAILABLE',service]+=1

def main(scope,path):
 now=iso(datetime.now(UTC).replace(microsecond=0));counts=Counter()
 def emit(t,c,s,n):print(json.dumps(dict(time=t,code=c,component=f'{scope}.{s}',count=n),separators=(',',':')),flush=True)
 if scope=='ai-lab':emit(now,'SKIP_SCOPE','server',1);return 0
 if scope!='production' or not os.path.isabs(path):return 2
 try:
  ids={}
  for service in SERVICE:
   r=cmd(['docker','compose','--project-directory',path,'-p','domly-backend','ps','-q','-a',service]);vals=r.stdout.split()
   ids[service]=vals if r.returncode==0 and 1<=len(vals)<=2 and all(re.fullmatch(r'[a-f0-9]{12,64}',v) for v in vals) else []
   if not ids[service]:counts[now,'STATE_UNAVAILABLE',service]+=1
   current(ids[service],service,counts,now)
  for storage,start,end in WINS:
   if ids[storage]:logs(ids[storage],storage,start,end,counts,True)
   else:counts[iso(start),'LOG_UNAVAILABLE',storage]+=1
  # Only historical log windows (plus a short post-window interval) for app-level follow-up; no requests replayed.
  for service in ('api','worker'):
   for start,end in [(start,end+timedelta(minutes=15)) for _,start,end in WINS]:
    if ids[service]:logs(ids[service],service,start,end,counts,False)
    else:counts[iso(start),'LOG_UNAVAILABLE',service]+=1
  for (t,c,s),n in sorted(counts.items()):emit(t,c,s,n)
 except Exception:
  emit(now,'CHECK_FAILED','server',1);return 1
 return 0
if __name__=='__main__':
 if len(sys.argv)!=3:sys.exit(2)
 sys.exit(main(*sys.argv[1:]))
