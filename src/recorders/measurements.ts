/** Anahtar: `GET /orders/:id`. Değer: milisaniye. */
export const SLOW_REQUEST = 'slow_request';
/** Anahtar: kişinin numarası. Değer: milisaniye. */
export const USER_REQUEST = 'user_request';
/** Anahtar: kişinin numarası; yalnız yavaş istekleri. Değer: milisaniye. */
export const SLOW_USER_REQUEST = 'slow_user_request';
/** Anahtarın ilk satırı sorguyu çalıştıran dosya (bulunamazsa boş), geri kalanı SQL. Değer: milisaniye. */
export const SLOW_QUERY = 'slow_query';
/** Anahtarın ilk satırı kuyruk, ikincisi işin adı. Değer: milisaniye. */
export const SLOW_JOB = 'slow_job';
/** Biten iş. Anahtar: kuyruk. Değer: milisaniye. */
export const JOB = 'job';
/** Bütün denemeleri tükenen iş. Anahtar: kuyruk. Değer: son denemenin milisaniyesi. */
export const FAILED_JOB = 'failed_job';
/** Başka sisteme atılan istek. Anahtar: `GET https://api.example.com/orders/:id`. Değer: milisaniye. */
export const SLOW_OUTGOING = 'slow_outgoing';

export const DEFAULT_SLOW_AFTER_MS = 1_000;
