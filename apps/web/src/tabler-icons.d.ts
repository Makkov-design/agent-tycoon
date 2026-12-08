/**
 * One Tabler icon module. The interface imports icons one file at a time (ui/Icon.tsx), so the
 * tests and the dev server never load the package's six thousand icons through its index.
 */
declare module '@tabler/icons-react/dist/esm/icons/*.mjs' {
  import type { IconNode, TablerIcon } from '@tabler/icons-react';
  const Icon: TablerIcon;
  export default Icon;
  export const __iconNode: IconNode;
}
