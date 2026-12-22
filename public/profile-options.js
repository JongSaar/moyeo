export const backgrounds = ['', '/backgrounds/studio.jpg', '/backgrounds/forest.jpg', '/backgrounds/loft.jpg']

// Only inline JPEG thumbnails may be displayed in meeting tiles.
export function validAvatar(value) {
  return typeof value === 'string' && value.length <= 32768 &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value)
}
