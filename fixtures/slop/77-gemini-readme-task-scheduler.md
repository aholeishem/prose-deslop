# ChronoPulse

**ChronoPulse** is a lightweight, zero-dependency task-scheduling library for running cron jobs, delayed tasks, and recurring background workflows with predictable timing and clean failure handling.

Designed for services that need reliable scheduling without standing up a separate distributed message broker, ChronoPulse keeps job definitions close to your application code while remaining easy to test and observe.

## Key Features

- **Flexible Cadences:** Schedule tasks using standard cron expressions, fixed intervals, or one-off future timestamps.
- **Overlap & Concurrency Control:** Prevent duplicate runs of slow jobs or cap parallel execution per task key.
- **Retries & Backoff:** Configure automatic retries with exponential backoff and jitter for transient failures.
- **Graceful Shutdown:** Let in-flight tasks finish within a timeout window before closing down the process.
- **Observability Hooks:** Emit lifecycle events (`scheduled`, `start`, `success`, `failure`, `retry`) to plug into your existing logger or metrics pipeline.

## Quick Example

```typescript
import { createScheduler } from "chronopulse";

const scheduler = createScheduler();

scheduler.every("5m", async () => {
  await syncInventoryCache();
});

scheduler.cron("0 2 * * *", async () => {
  await purgeExpiredSessions();
}, {
  timezone: "UTC",
  preventOverlap: true,
});

await scheduler.start();
```

## When to Use ChronoPulse

ChronoPulse fits best when you run one or more worker/app instances and want in-process scheduling with clear hooks and minimal setup. If you need cross-region durability, massive multi-thousand-worker queues, or complex workflow state machines, pair it with or use a dedicated distributed queue instead.

*Licensed under the MIT License.*
