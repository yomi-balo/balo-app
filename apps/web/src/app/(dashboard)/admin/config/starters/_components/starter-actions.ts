/** What the page's sections can ask the workspace to do. Each takes the starter's id. */
export interface StarterActions {
  approve: (id: string) => void;
  hide: (id: string) => void;
  restore: (id: string) => void;
  move: (id: string, direction: 'up' | 'down') => void;
  openEdit: (id: string) => void;
  openMerge: (id: string) => void;
}
