export const GLOBAL_PROJECT_ID = '__global__';
export const GLOBAL_PROJECT_NAME = 'Global Scratchpad';

export const BLACKBOARD_DIR_NAME = '.blackboard';
export const MASTER_BOARD_FILENAME = 'project.md';
export const SUB_BOARDS_DIR_NAME = 'boards';

export const APP_RESOURCE_URI = 'ui://blackboard/app.html';
export const APP_RESOURCE_MIME_TYPE = 'text/html;profile=mcp-app';

export const MAX_PROPOSAL_HISTORY = 50;
export const MAX_SNAPSHOTS_PER_BOARD = 10;

export const SLUG_PATTERN = /^[a-zA-Z0-9\u4e00-\u9fa5_-]{1,64}$/;

export const WINDOWS_RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);
