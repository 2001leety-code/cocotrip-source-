// @vitest-environment jsdom
/** 사진을 여러 장 올리는 동안 지우거나 고친 것이, 다음 사진이 올라가는 순간 되돌아가면 안 된다. */
import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Photo = { url: string; alt: { ko: string; en: string; ja: string; zh: string } };
const state = vi.hoisted(() => ({ uploads: [] as ((photo: unknown) => void)[], removals: [] as (() => void)[], errors: [] as string[] }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: (text: string) => state.errors.push(text) } }));
vi.mock('@/lib/storage-upload', () => ({
  uploadTourPhoto: () => new Promise((resolve) => { state.uploads.push(resolve); }),
  deleteTourPhoto: () => new Promise<void>((resolve) => { state.removals.push(resolve); }),
}));

import { PhotoUploader } from '@/components/admin/PhotoUploader';

void React;
const photo = (url: string): Photo => ({ url, alt: { ko: url, en: '', ja: '', zh: '' } });
const changes: string[][] = [];
function Gallery({ start }: { start: Photo[] }) {
  const [photos, setPhotos] = useState(start);
  return <PhotoUploader tourId="T" bucket="gallery" multiple value={photos as never} onChange={(next) => { changes.push((next as unknown as Photo[]).map((p) => p.url)); setPhotos(next as never); }} />;
}
const pick = (view: { container: HTMLElement }, count: number) => fireEvent.change(view.container.querySelector('input[type=file]')!, { target: { files: Array.from({ length: count }, (_, i) => new File(['x'], `${i}.jpg`, { type: 'image/jpeg' })) } });
const uploaded = (index: number, url: string) => act(async () => { state.uploads[index](photo(url)); });

beforeEach(() => { state.uploads = []; state.removals = []; state.errors = []; changes.length = 0; vi.stubGlobal('confirm', () => true); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('사진 올리기와 지우기', () => {
  it('올리는 도중 지운 사진은 다음 사진이 올라가도 돌아오지 않는다', async () => {
    const view = render(<Gallery start={[photo('old')]} />);
    pick(view, 2);
    await uploaded(0, 'new-1');
    fireEvent.click(screen.getAllByTitle('삭제')[0]);
    await uploaded(1, 'new-2');
    await act(async () => { state.removals[0](); });
    expect(changes.at(-1)).toEqual(['new-1', 'new-2']);
  });

  it('올리는 도중 다른 탭으로 가면 넣지 않고 말한다', async () => {
    const view = render(<Gallery start={[photo('old')]} />);
    pick(view, 1);
    view.unmount();
    await uploaded(0, 'new-1');
    expect(changes).toEqual([]);
    expect(state.errors[0]).toContain('화면이 바뀌어');
  });
});
