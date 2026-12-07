import dictionary from './data/dictionary.json';

const app = document.getElementById('app');
if (app) app.textContent = `${dictionary.elements.length} elements`;
