/**
 * Every request that matched a route, signed in or not. The key is always `ALL_REQUESTS`: the total costs one row per
 * slot however many routes and users there are. Value: milliseconds.
 */
export const REQUEST = 'request';
export const ALL_REQUESTS = 'all';
/** The slow ones among `REQUEST`. Key: `GET /orders/:id`. Value: milliseconds. */
export const SLOW_REQUEST = 'slow_request';
/** The ones among `REQUEST` whose user is known. Key: the user's id. Value: milliseconds. */
export const USER_REQUEST = 'user_request';
/** Key: the user's id; only their slow requests. Value: milliseconds. */
export const SLOW_USER_REQUEST = 'slow_user_request';
/** The key's first line is the file that ran the query (empty if not found), the rest the SQL. Value: milliseconds. */
export const SLOW_QUERY = 'slow_query';
/** The key's first line is the queue, the second the job's name. Value: milliseconds. */
export const SLOW_JOB = 'slow_job';
/** A finished job. Key: the queue. Value: milliseconds. */
export const JOB = 'job';
/** A job that used up all its attempts. Key: the queue. Value: milliseconds of the last attempt. */
export const FAILED_JOB = 'failed_job';
/** A request sent to another system. Key: `GET https://api.example.com/orders/:id`. Value: milliseconds. */
export const SLOW_OUTGOING = 'slow_outgoing';
/**
 * An unexpected error. The key's first line is the error's name, the second the file and line it was thrown from
 * (empty if not found). It has no value.
 */
export const ERROR = 'error';
/** A stalled process. Key: the process name. Value: milliseconds of the longest stall in the measuring interval. */
export const EVENT_LOOP_DELAY = 'event_loop_delay';

export const DEFAULT_SLOW_AFTER_MS = 1_000;
