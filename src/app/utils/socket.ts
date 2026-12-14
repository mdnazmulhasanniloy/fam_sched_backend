/**
 * Sends a socket event only to the given user's sockets (room `user:<id>`).
 * Never broadcast per-user data with io.emit: every connected client would get it.
 */
export const emitToUser = (
  userId: string | undefined | null,
  event: string,
  payload: unknown,
) => {
  const io = global.socketio;
  if (!io || !userId) return;
  io.to(`user:${userId}`).emit(event, payload);
};

/** Tells each user's app to reload its calendar (`events::<userId>`). */
export const emitCalendarChanged = (
  userIds: Iterable<string | undefined | null>,
  payload: Record<string, unknown> = {},
) => {
  const seen = new Set<string>();
  for (const id of userIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    emitToUser(id, `events::${id}`, payload);
  }
};
