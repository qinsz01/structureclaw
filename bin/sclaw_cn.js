#!/usr/bin/env node
import { main } from './sclaw.js';
process.env.SCLAW_PROFILE = 'cn';
main().catch(error => { console.error(error.message); process.exitCode = 1; });
