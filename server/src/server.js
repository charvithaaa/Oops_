import mongoose from 'mongoose';
import { createApp } from './app.js';
import { getEnvironment } from './config/env.js';

const environment = getEnvironment();

try {
  await mongoose.connect(environment.MONGODB_URI);
  createApp({ clientOrigin: environment.CLIENT_ORIGIN }).listen(environment.PORT, () => {
    console.log(`Oops! API listening on port ${environment.PORT}`);
  });
} catch (error) {
  console.error('Unable to start Oops! API:', error);
  process.exitCode = 1;
}

