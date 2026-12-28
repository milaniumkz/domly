// Fixed-cardinality, process-local telemetry. Never serialize driver errors, SQL,
// object keys, arguments, request identifiers, or SDK response bodies.
import {errorMonitor} from 'node:events';
import type {Readable} from 'node:stream';

type System = 'postgres' | 'minio';
type Operation = 'query' | 'connect' | 'begin' | 'commit' | 'rollback' |
  'bucket_exists' | 'make_bucket' | 'put_object' | 'get_object' | 'get_object_stream' |
  'stat_object' | 'remove_object' | 'set_bucket_policy' | 'list_buckets' | 'bucket_create_recheck';
type Category = 'none' | 'unknown' | 'connection' | 'timeout' | 'cancelled_or_timeout' | 'application_rejection' | 'constraint' |
  'transaction' | 'query_invalid' | 'permission' | 'resource' | 'storage' |
  'missing' | 'conflict' | 'request_invalid' | 'service_unavailable';
type Status = 'none' | 'unknown' | '4xx' | '5xx' | 'transport' | 'sqlstate';
type Outcome = 'success' | 'failure' | 'retry' | 'retry_success' | 'retry_failure' | 'negative';
interface Sample {system:System; operation:Operation; category:Category; status:Status; outcome:Outcome; count:number}
const readCode = (error:unknown):string => {
  // Driver properties may even be getters. Never let telemetry throw.
  try {
    const code=(error as {code?:unknown}|null)?.code;
    return typeof code==='string' ? code : '';
  } catch { return ''; }
};
const transport: Record<string, Category> = Object.freeze({
  ECONNRESET:'connection', ECONNREFUSED:'connection', EPIPE:'connection',
  EHOSTUNREACH:'connection', ENETUNREACH:'connection', ENOTFOUND:'connection',
  EAI_AGAIN:'connection', ETIMEDOUT:'timeout', ESOCKETTIMEDOUT:'timeout'
});
const s3: Record<string, Category> = Object.freeze({
  AccessDenied:'permission', InvalidAccessKeyId:'permission', SignatureDoesNotMatch:'permission',
  NoSuchKey:'missing', NoSuchBucket:'missing', NotFound:'missing',
  BucketAlreadyExists:'conflict', BucketAlreadyOwnedByYou:'conflict', BucketNotEmpty:'conflict',
  InvalidArgument:'request_invalid', InvalidRequest:'request_invalid', InvalidBucketName:'request_invalid',
  EntityTooLarge:'request_invalid', BadDigest:'request_invalid', MalformedXML:'request_invalid',
  SlowDown:'resource', ServiceUnavailable:'service_unavailable', InternalError:'storage',
  InsufficientStorage:'storage', XMinioStorageFull:'storage', RequestTimeout:'timeout'
});
export function classifyStorageFailure(system:System,error:unknown):{category:Category;status:Status} {
  const code=readCode(error);
  if(Object.hasOwn(transport, code)) return {category:transport[code],status:'transport'};
  if(system==='postgres') {
    if(!/^[0-9A-Z]{5}$/.test(code)) {
      // node-postgres query timeout may have no code. Match the exact driver
      // sentinel only; never log or pattern-match arbitrary SQL/error text.
      try {if((error as {message?:unknown}|null)?.message==='Query read timeout') return {category:'timeout',status:'transport'};} catch { /* unknown */ }
      return {category:'unknown',status:'unknown'};
    }
    const prefix=code.slice(0,2);
    const category:Category=code==='57014'?'cancelled_or_timeout':code==='P0001'?'application_rejection':
      code==='42501'||prefix==='28'?'permission':
      prefix==='08'?'connection':prefix==='23'?'constraint':
      ['25','40'].includes(prefix)?'transaction':
      ['22','42'].includes(prefix)?'query_invalid':
      ['53','54','55'].includes(prefix)?'resource':
      prefix==='58'?'storage':prefix==='57'?'service_unavailable':'unknown';
    return {category,status:'sqlstate'};
  }
  let status:Status='unknown';
  try {
    const n=(error as {statusCode?:unknown}|null)?.statusCode;
    if(typeof n==='number' && Number.isInteger(n)) status=n>=400&&n<500?'4xx':n>=500&&n<600?'5xx':'unknown';
  } catch { /* retain unknown */ }
  return {category:Object.hasOwn(s3,code)?s3[code]:status==='5xx'?'service_unavailable':'unknown',status};
}
export class StorageDiagnostics {
  private samples = new Map<string,Sample>();
  private timer?:NodeJS.Timeout;
  constructor(private readonly sink:(line:string)=>void=(line)=>console.info(line),private readonly intervalMs=60_000) {}
  private record(system:System,operation:Operation,outcome:Outcome,category:Category='none',status:Status='none') {
    // All key parts are fixed enumerations, never driver-supplied values.
    try {
      const key=[system,operation,outcome,category,status].join(':');
      const prior=this.samples.get(key);
      if(prior) prior.count=Math.min(Number.MAX_SAFE_INTEGER,prior.count+1);
      else this.samples.set(key,{system,operation,outcome,category,status,count:1});
      if(!this.timer) {
        this.timer=setTimeout(()=>{this.timer=undefined;this.flush();},this.intervalMs);
        this.timer.unref();
      }
    } catch { /* telemetry cannot fail an operation */ }
  }
  async observe<T>(system:System,operation:Operation,work:()=>Promise<T>):Promise<T> {
    try {
      const value=await work();
      this.record(system,operation,value===false?'negative':'success');
      return value;
    } catch(error) {
      const {category,status}=classifyStorageFailure(system,error);
      this.record(system,operation,'failure',category,status);
      throw error;
    }
  }
  // Call only when the pre-existing application logic truly performs a recheck.
  async recheckBucket<T>(work:()=>Promise<T>):Promise<T> {
    this.record('minio','bucket_create_recheck','retry');
    try {
      const result=await work();
      this.record('minio','bucket_create_recheck',result===true?'retry_success':'retry_failure');
      return result;
    } catch(error) {
      const {category,status}=classifyStorageFailure('minio',error);
      this.record('minio','bucket_create_recheck','retry_failure',category,status);
      throw error;
    }
  }
  observeReadStream(stream:Readable) {
    // errorMonitor observes but does not handle stream errors or alter flow.
    let done=false;
    const finish=(outcome:Outcome,error?:unknown)=>{
      if(done)return;
      done=true;
      if(outcome==='failure' && error!==undefined){
        const {category,status}=classifyStorageFailure('minio',error);
        this.record('minio','get_object_stream',outcome,category,status);
      }else this.record('minio','get_object_stream',outcome);
    };
    stream.once(errorMonitor,error=>finish('failure',error));
    stream.once('end',()=>finish('success'));
    stream.once('close',()=>finish('negative')); // aborted/closed before end, not success
  }
  flush() {
    if(this.timer){clearTimeout(this.timer);this.timer=undefined;}
    const snapshot=[...this.samples.values()];
    this.samples.clear();
    if(!snapshot.length)return;
    try {this.sink(JSON.stringify({level:'info',message:'storage_diagnostics_v1',samples:snapshot}));} catch { /* never interrupt app */ }
  }
}
export const storageDiagnostics=new StorageDiagnostics();
const minioOperations = Object.freeze({
  bucketExists:'bucket_exists',makeBucket:'make_bucket',putObject:'put_object',
  getObject:'get_object',statObject:'stat_object',removeObject:'remove_object',
  setBucketPolicy:'set_bucket_policy',listBuckets:'list_buckets'
} as const);
// Observe only the promise-based SDK methods currently used by the application.
// Internal SDK retries are not observable at this boundary and are never inferred.
export function observeMinioClient<T extends object>(client:T,diagnostics=storageDiagnostics):T {
  return new Proxy(client,{
    get(target,property) {
      const method=Reflect.get(target,property,target);
      if(typeof method!=='function' || typeof property!=='string' || !Object.hasOwn(minioOperations,property)) return typeof method==='function'?method.bind(target):method;
      const operation=minioOperations[property as keyof typeof minioOperations];
      return (...args:unknown[])=>{
        // Preserve the SDK's callback overload unchanged (application uses promises).
        if(typeof args.at(-1)==='function')return method.apply(target,args);
        return diagnostics.observe('minio',operation,()=>method.apply(target,args)).then(result=>{
          if(operation==='get_object') {try {diagnostics.observeReadStream(result as Readable);} catch { /* preserve resolved stream */ }}
          return result;
        });
      };
    }
  });
}
