#!/usr/bin/env node

/**
 * Script to start the automation service
 * Run this with: node scripts/start-automation.js
 */

const { automationService } = require('./automation-service.ts');

console.log('🤖 Starting Automation Service...');

automationService.start().catch((error) => {
  console.error('❌ Failed to start automation service:', error);
  process.exit(1);
});

// Graceful shutdown handlers
process.on('SIGINT', async () => {
  console.log('\n🛑 Received SIGINT, shutting down gracefully...');
  await automationService.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\n🛑 Received SIGTERM, shutting down gracefully...');
  await automationService.stop();
  process.exit(0);
});

console.log('✅ Automation service started successfully!');
console.log('📝 Press Ctrl+C to stop the service');
