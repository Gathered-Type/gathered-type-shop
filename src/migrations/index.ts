import * as migration_20261024_023827_initial from './20261024_023827_initial';
import * as migration_20261024_050612_content_links from './20261024_050612_content_links';

export const migrations = [
  {
    up: migration_20261024_023827_initial.up,
    down: migration_20261024_023827_initial.down,
    name: '20261024_023827_initial',
  },
  {
    up: migration_20261024_050612_content_links.up,
    down: migration_20261024_050612_content_links.down,
    name: '20261024_050612_content_links'
  },
];
