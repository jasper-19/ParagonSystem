import { imageVariant } from './image-variant.util';

describe('image variants for protected publication media', () => {
  it('requests variants from the guarded library route without changing the media ID', () => {
    const url = 'https://api.example.test/api/media/11111111-1111-4111-8111-111111111111/file';
    expect(imageVariant(url, 'thumbnail')).toBe(`${url}?variant=thumbnail`);
    expect(imageVariant(url, 'medium')).toBe(`${url}?variant=medium`);
    expect(imageVariant(url, 'large')).toBe(url);
  });

  it('keeps legacy variants on the configured proxy and leaves other images intact', () => {
    expect(imageVariant('https://api.example.test/api/media/objects/media/fixture/large.webp', 'medium'))
      .toBe('https://api.example.test/api/media/objects/media/fixture/medium.webp');
    expect(imageVariant('https://example.test/cover.jpg', 'thumbnail')).toBe('https://example.test/cover.jpg');
    expect(imageVariant(undefined, 'medium')).toBe('');
  });
});
