import { memoryStorage } from '../src/index.js';
import { describeStorage } from './storageContract.js';

describeStorage('bellek', async () => memoryStorage());
