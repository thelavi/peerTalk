// Invite links look like https://host/?invite=<token>.
export const inviteToken = (): string | null =>
  new URLSearchParams(window.location.search).get("invite");

export const inviteLink = (token: string): string =>
  `${window.location.origin}/?invite=${token}`;

export const clearInviteFromUrl = (): void =>
  window.history.replaceState(null, "", window.location.pathname);
