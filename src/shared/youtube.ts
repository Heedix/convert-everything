export function youtubeVideoId(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('Enter a YouTube video link.')
  let url: URL
  try { url = new URL(value.trim()) } catch { throw new Error('Enter a valid YouTube video link.') }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error('Enter an HTTPS YouTube video link.')
  let id: string | null = null
  if (url.hostname === 'youtu.be') id = url.pathname.slice(1)
  else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v')
    else id = /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(url.pathname)?.[1] ?? null
  }
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error('Enter a link to one YouTube video.')
  return id
}
