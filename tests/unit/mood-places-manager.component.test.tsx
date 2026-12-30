// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MoodPlacesManager } from '@/components/admin/MoodPlacesManager';
import { authFetch } from '@/lib/authFetch';

vi.mock('@/lib/authFetch', () => ({ authFetch: vi.fn() }));

afterEach(cleanup);

it('주소만 바꾸면 별명을 덮어쓰지 않고, 별명을 고치면 쉼표로 나눠 보낸다', async () => {
  const place = { id: 'sky', name: '별빛관', address: '가상길 하나', aliases: ['별', '빛'] };
  const saves: unknown[] = [];
  vi.mocked(authFetch).mockImplementation(async (_, options) => {
    if (options?.body) saves.push(JSON.parse(String(options.body)));
    return Response.json({ ok: true, places: [place], data: { updated: true } });
  });
  render(<MoodPlacesManager open onClose={vi.fn()} />);
  const edit = () => screen.findByRole('button', { name: '별빛관 수정' });
  fireEvent.click(await edit());
  expect(screen.getByLabelText('별명')).toHaveValue('별, 빛');
  fireEvent.change(screen.getByLabelText('주소'), { target: { value: '가상길 둘' } });
  fireEvent.click(screen.getByText('저장'));
  fireEvent.click(await edit());
  expect(saves[0]).toEqual({ id: 'sky', name: '별빛관', address: '가상길 둘', isDirector: false });
  fireEvent.change(screen.getByLabelText('별명'), { target: { value: '달, , 해 ' } });
  fireEvent.click(screen.getByText('저장'));
  await screen.findByText('추가');
  expect(saves[1]).toMatchObject({ aliases: ['달', '해'] });
});
