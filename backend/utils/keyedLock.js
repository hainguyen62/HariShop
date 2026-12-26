const chains = new Map()

// Chạy lần lượt các tác vụ cùng khóa trong một tiến trình
export const withLock = async (key, task) => {
  const previous = chains.get(key) || Promise.resolve()
  const current = previous.catch(() => {}).then(task)
  chains.set(key, current)
  try {
    return await current
  } finally {
    if (chains.get(key) === current) chains.delete(key)
  }
}
