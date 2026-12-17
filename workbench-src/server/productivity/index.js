import { setupAgent } from './agent.js';
import { setupNews } from './news.js';
import { setupNotes } from './notes.js';
import { seedTodos, setupTodos } from './todos.js';

export { agentRouter } from './agent.js';
export { createNewsRefresher, externalNews, newsRouter } from './news.js';
export { readPublicFeed } from './feed-fetch.js';
export { notesRouter } from './notes.js';
export { scanTodoReminders, todosRouter } from './todos.js';

export function setupProductivity(db) {
  setupTodos(db);
  setupNotes(db);
  setupNews(db);
  setupAgent(db);
}

export function seedProductivity(db, now) {
  seedTodos(db, now);
}
