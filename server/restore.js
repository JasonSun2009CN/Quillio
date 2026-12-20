import { restoreBackup } from './backup.js';

const [, , file, destination] = process.argv;
if (!file || !destination) throw new Error('Usage: npm run restore -- backup.quillio new-directory');
await restoreBackup(file, destination);
console.log('Workspace restored to', destination);
