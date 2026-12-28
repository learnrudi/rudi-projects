// The original names remain valid while the same six registered objects are renamed.
export const ownerLabel="RUDI Workspace — Owner";
export const workspaceLabel="RUDI Workspace";
export const guestLabel="RUDI Workspace — Guests";
export const knownOwnerPolicy=value=>[ownerLabel,"RUDI Projects pilot owner"].includes(value);
export const knownWorkspace=value=>[workspaceLabel,"RUDI Projects online workspace"].includes(value);
export const knownGuest=value=>[guestLabel,"RUDI Projects shared guests"].includes(value);
