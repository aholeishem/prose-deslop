# Tasker

A lightweight, dependency-free task-scheduling library for running jobs on a schedule, with cron expressions, intervals, and one-off delays.

[![Build Status](https://img.shields.io/badge/build-passing-brightgreen)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

## Why Tasker?

Scheduling should be simple. Tasker gives you a small, predictable API for running work at the right time, without pulling in a heavy framework or external services.

- **Flexible schedules:** cron expressions, fixed intervals, or one-time delays
- **Reliable:** automatic retries with configurable backoff
- **Concurrency control:** limit how many jobs run at once
- **Persistence-ready:** plug in your own storage backend to survive restarts
- **Observable:** lifecycle events for logging and monitoring
- **Zero dependencies** and fully typed

## Installation

```bash
npm install tasker-scheduler
```

## Quick Start

```js
import { Scheduler } from "tasker-scheduler";

const scheduler = new Scheduler();

// Run every day at 9:00 AM
scheduler.cron("0 9 * * *", async () => {
  await sendDailyReport();
});

// Run every 30 seconds
scheduler.every("30s", () => {
  console.log("heartbeat");
});

// Run once after 5 minutes
scheduler.after("5m", () => cleanupTempFiles());

scheduler.start();
```

## Handling Failures

```js
scheduler.every("1m", syncData, {
  retries: 3,
  backoff: "exponential",
});
```

## Contributing

Contributions are welcome. Please open an issue to discuss larger changes before submitting a pull request, and see [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

## License

MIT
