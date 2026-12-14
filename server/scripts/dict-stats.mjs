import { loadDictionary } from '../server/dictionary.js';
const d = loadDictionary();
console.log('Записи по категорија:', d.counts());
console.log('Конфликти:', d.conflicts().length);
