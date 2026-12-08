// Content version this build was made from. A server whose CONTENT_VERSION is below the live
// config's minContentVersion retires itself (scripts/ops-config.sh min-content-version). Bump it in
// a release whose older servers must stop running, then raise the minimum once that build is live.
export const CONTENT_VERSION = 1;
