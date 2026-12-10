import { errorReporter, reportUncaught } from './livingspec-wake-engine/index.mjs';

export const dsnEnv = 'LIVINGSPEC_HOOKS_SENTRY_DSN';
export const environmentEnv = 'LIVINGSPEC_HOOKS_SENTRY_ENVIRONMENT';
export const keychainService = 'livingspec-hooks-sentry-dsn';

const lostAccess = new Set([401, 403, 404]);
const retriesBeforeReport = 3;

export const hookReporter = (hook, options = {}) =>
  errorReporter({
    hook,
    logger: 'livingspec-hooks',
    release: 'mcp-writeback-kit',
    dsnEnv,
    environmentEnv,
    keychainService,
    ...options,
  });

export function reportCrashes(hook, options) {
  const reporter = hookReporter(hook, options);
  reportUncaught(reporter);
  return reporter;
}

export const quietPolls = {
  succeeded() {},
  retrying() {},
  stopped() {},
};

export function pollReports(reporter, { request }) {
  let streak = 0;
  return {
    succeeded() {
      streak = 0;
    },
    retrying(error, key) {
      streak += 1;
      if (streak >= retriesBeforeReport) {
        return reporter.reportOnce(key, error, { service: 'livingspec', request });
      }
      return Promise.resolve(false);
    },
    stopped(status) {
      if (lostAccess.has(status)) {
        return Promise.resolve(false);
      }
      return reporter.reportOnce(`stopped:${status}`, statusError(status, request), {
        service: 'livingspec',
        request,
        status: String(status),
      });
    },
  };
}

export const statusError = (status, request) =>
  new Error(`Living Spec answered ${status} to ${request}`);
