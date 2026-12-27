// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import InquiryResponsePanel from '../../src/components/admin/InquiryResponsePanel';
import { forgetJobs } from '../../src/lib/jobs';

void React;

function response(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

const workflow = {
  draftStatus: 'ready',
  draftSubject: 'Your CocoTrip inquiry',
  draftBody: 'A coordinator reviewed your request and will reply with the next steps.',
  draftLanguage: 'en',
  draftSource: 'ai',
  draftRevision: 2,
  deliveryStatus: 'not_sent',
};

beforeEach(() => {
  cleanup();
  forgetJobs();
  vi.restoreAllMocks();
  vi.stubGlobal('fetch', vi.fn());
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

describe('InquiryResponsePanel', () => {
  it('자동 접수 성공을 최종 답변 완료와 분리해 표시한다', () => {
    render(
      <InquiryResponsePanel
        inquiryId="ack-sent-final-open"
        email="stored@example.com"
        workflow={workflow}
        ackWorkflow={{ deliveryStatus: 'sent', deliveredAtMs: Date.now(), deliveryAttempts: 1 }}
        getIdToken={async () => 'admin-token'}
      />,
    );

    expect(screen.getByText('자동 접수: 발송됨')).toBeInTheDocument();
    expect(screen.getByText(/최종 견적·상담 답변은 아래에서 별도로 검토/)).toBeInTheDocument();
    expect(screen.getByText('검토 전')).toBeInTheDocument();
    expect(screen.queryByText('답변 완료')).toBeNull();
    expect(screen.getByRole('button', { name: /고객 이메일 발송/ })).toBeEnabled();
  });

  it('자동 접수 결과 불명도 최종 답변 완료로 보이지 않게 경고한다', () => {
    render(
      <InquiryResponsePanel
        inquiryId="ack-unknown-final-open"
        email="stored@example.com"
        workflow={workflow}
        ackWorkflow={{
          deliveryStatus: 'outcome_unknown',
          lastDeliveryErrorCode: 'SMTP_TIMEOUT',
          deliveryAttempts: 1,
        }}
        getIdToken={async () => 'admin-token'}
      />,
    );

    expect(screen.getByText('자동 접수: 실제 발송 확인 필요')).toBeInTheDocument();
    expect(screen.getByText(/최종 답변 완료로 처리되지 않았으며 자동 재발송도 하지 않습니다/)).toBeInTheDocument();
    expect(screen.getByText('코드: SMTP_TIMEOUT')).toBeInTheDocument();
    expect(screen.queryByText('답변 완료')).toBeNull();
    expect(screen.getByRole('button', { name: /고객 이메일 발송/ })).toBeEnabled();
  });

  it('자동 접수 상태만 바뀌어도 운영자가 편집 중인 최종 답변을 지우지 않는다', () => {
    const view = render(
      <InquiryResponsePanel
        inquiryId="editing-while-ack-updates"
        email="stored@example.com"
        workflow={workflow}
        ackWorkflow={{ deliveryStatus: 'retryable', deliveryAttempts: 1 }}
        getIdToken={async () => 'admin-token'}
      />,
    );
    fireEvent.change(screen.getByLabelText('이메일 제목'), {
      target: { value: 'Operator is editing this subject' },
    });
    fireEvent.change(screen.getByLabelText('고객에게 보낼 내용'), {
      target: { value: 'Operator is still editing this final response.' },
    });

    view.rerender(
      <InquiryResponsePanel
        inquiryId="editing-while-ack-updates"
        email="stored@example.com"
        workflow={workflow}
        ackWorkflow={{ deliveryStatus: 'sent', deliveredAtMs: Date.now(), deliveryAttempts: 2 }}
        getIdToken={async () => 'admin-token'}
      />,
    );

    expect(screen.getByLabelText('이메일 제목')).toHaveValue('Operator is editing this subject');
    expect(screen.getByLabelText('고객에게 보낼 내용')).toHaveValue(
      'Operator is still editing this final response.',
    );
    expect(screen.getByText('자동 접수: 발송됨')).toBeInTheDocument();
  });

  it('운영자가 검토한 저장 초안과 revision만 고객 발송 API로 보낸다', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(response(200, { ok: true, code: 'SENT' }));
    const getIdToken = vi.fn(async () => 'admin-token');

    render(
      <InquiryResponsePanel
        inquiryId="inquiry-1"
        email="stored@example.com"
        workflow={workflow}
        getIdToken={getIdToken}
      />,
    );

    fireEvent.change(screen.getByLabelText('고객에게 보낼 내용'), {
      target: { value: 'This is the response reviewed and edited by the operator before sending.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));

    // 화면이 뜰 때 한국어 뜻 스위치를 한 번 읽는다(/api/admin-reply-korean). 발송은 한 번뿐이어야 한다.
    const sent = () => fetchMock.mock.calls.filter(([url]) => url !== '/api/admin-reply-korean');
    await waitFor(() => expect(sent()).toHaveLength(1));
    const [url, init] = sent()[0];
    expect(url).toBe('/api/admin-inquiry-response');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer admin-token' });
    expect(JSON.parse(String(init?.body))).toMatchObject({
      inquiryId: 'inquiry-1',
      action: 'send',
      expectedDraftRevision: 2,
      subject: 'Your CocoTrip inquiry',
      body: 'This is the response reviewed and edited by the operator before sending.',
    });
    expect(await screen.findByText('고객 이메일 발송이 확인되었습니다.')).toBeInTheDocument();
    expect(screen.getByText('답변 완료')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
  });

  it('부모 목록 새로고침 없이도 방금 생성한 첫 초안을 표시하고 발송 가능하게 만든다', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(response(200, {
      ok: true,
      code: 'DRAFT_READY',
      workflow: { ...workflow, draftRevision: 1 },
    }));

    render(
      <InquiryResponsePanel
        inquiryId="new-inquiry"
        email="stored@example.com"
        getIdToken={async () => 'admin-token'}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '답변 초안 만들기' }));

    expect(await screen.findByDisplayValue('Your CocoTrip inquiry')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /고객 이메일 발송/ })).toBeEnabled();
  });

  it('재시도 상태에서는 실제 승인·보관된 본문을 보여주고 새 발송 버튼을 숨긴다', () => {
    render(
      <InquiryResponsePanel
        inquiryId="retryable-1"
        email="stored@example.com"
        workflow={{
          ...workflow,
          reviewStatus: 'approved',
          approvedSubject: 'Operator approved subject',
          approvedBody: 'This exact operator-approved response is the one queued for retry.',
          approvedRevision: 2,
          deliveryStatus: 'retryable',
          nextDeliveryAttemptAtMs: Date.now() + 60_000,
        }}
        getIdToken={async () => 'admin-token'}
      />,
    );

    expect(screen.getByLabelText('이메일 제목')).toHaveValue('Operator approved subject');
    expect(screen.getByLabelText('고객에게 보낼 내용')).toHaveValue(
      'This exact operator-approved response is the one queued for retry.',
    );
    expect(screen.getByLabelText('고객에게 보낼 내용')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
    expect(screen.getByRole('button', { name: /안전 재시도/ })).toBeInTheDocument();
  });

  it('202 결과 불명 응답도 즉시 잠그고 보낸편지함 확인 단계로 전환한다', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(response(202, { ok: false, code: 'OUTCOME_UNKNOWN' }));

    render(
      <InquiryResponsePanel
        inquiryId="unknown-after-send"
        email="stored@example.com"
        workflow={workflow}
        getIdToken={async () => 'admin-token'}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));

    expect(await screen.findByText(/메일 서버에 넘긴 뒤 결과를 확인하지 못했습니다/)).toBeInTheDocument();
    expect(screen.getByText(/중복 발송을 막기 위해 자동 재시도하지 않습니다/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
  });

  it.each([
    ['연결이 끊김', async () => { throw new TypeError('Failed to fetch'); }],
    ['읽을 수 없는 답', async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('x'); } })],
    ['빈 답', async () => response(200, {})],
    ['까닭을 모르는 서버 오류', async () => response(500, { ok: false, code: 'INTERNAL_ERROR' })],
    ['시간 초과', async () => ({ ok: false, status: 504, json: async () => { throw new SyntaxError('x'); } })],
  ])('보내다가 %s: 보냈다고도 안 됐다고도 하지 않고 다시 보내기를 잠근다', async (_name, answer) => {
    vi.mocked(fetch).mockImplementation(answer as never);
    render(<InquiryResponsePanel inquiryId="lost" email="stored@example.com" workflow={workflow} getIdToken={async () => 'admin-token'} />);
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    expect(await screen.findByText('실제 발송 여부 확인 필요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
    expect(screen.queryByText(/발송이 확인되었습니다/)).toBeNull();
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('admin-inquiry-response'))).toHaveLength(1);
  });

  it('갔는지 모르는 답장은 칸을 닫았다 다시 열어도 잠겨 있고, 보낸편지함을 본 뒤에만 풀린다', async () => {
    const panel = () => render(<InquiryResponsePanel inquiryId="lost" email="stored@example.com" workflow={workflow} getIdToken={async () => 'admin-token'} />);
    vi.mocked(fetch).mockImplementation((async () => { throw new TypeError('Failed to fetch'); }) as never);
    panel();
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await screen.findByText('실제 발송 여부 확인 필요');
    cleanup();
    panel();
    expect(screen.getByText('실제 발송 여부 확인 필요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
    // 서버에는 보낸 기록이 없다. 1분이 지나기 전에는 아직 풀지 않는다.
    vi.mocked(fetch).mockImplementation((async () => response(409, { ok: false, code: 'NOT_OUTCOME_UNKNOWN', workflow })) as never);
    fireEvent.click(screen.getByRole('button', { name: '실제 발송 안 됨' }));
    await screen.findByText(/서버가 아직 보내는 중일 수 있습니다/);
    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    fireEvent.click(screen.getByRole('button', { name: '실제 발송 안 됨' }));
    expect(await screen.findByRole('button', { name: /고객 이메일 발송/ })).toBeEnabled();
  });

  it('보낸 기록이 서버에 있으면 "안 됨"을 눌러도 다시 보내기를 내지 않는다', async () => {
    vi.mocked(fetch).mockImplementation((async () => { throw new TypeError('Failed to fetch'); }) as never);
    render(<InquiryResponsePanel inquiryId="lost" email="stored@example.com" workflow={workflow} getIdToken={async () => 'admin-token'} />);
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await screen.findByText('실제 발송 여부 확인 필요');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    vi.mocked(fetch).mockImplementation((async () => response(409, { ok: false, code: 'NOT_OUTCOME_UNKNOWN', workflow: { ...workflow, deliveryStatus: 'sent' } })) as never);
    fireEvent.click(screen.getByRole('button', { name: '실제 발송 안 됨' }));
    await screen.findByText(/서버에는 결과가 이미 적혀 있습니다/);
    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
  });

  it.each([[202, 'OUTCOME_UNKNOWN', '실제 발송 여부 확인 필요'], [409, 'SEND_IN_PROGRESS', '실제 발송 여부 확인 필요']] as const)('서버가 %i %s 라고 답한 뒤에도, 목록이 옛것인 채로 다시 열면 잠겨 있다', async (status, code, text) => {
    vi.mocked(fetch).mockImplementation((async () => response(status, { ok: false, code })) as never);
    const panel = () => render(<InquiryResponsePanel inquiryId="told" email="stored@example.com" workflow={workflow} getIdToken={async () => 'admin-token'} />);
    panel();
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull());
    await screen.findByText(code === 'OUTCOME_UNKNOWN' ? text : /발송 확인 중/);
    cleanup();
    panel();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
  });

  it('갔는지 모르는 답장은 목록이 뒤늦게 새 초안 번호의 "안 보냄"으로 바뀌어도 풀리지 않는다', async () => {
    vi.mocked(fetch).mockImplementation((async () => response(202, { ok: false, code: 'OUTCOME_UNKNOWN' })) as never);
    const panel = (over: object) => <InquiryResponsePanel inquiryId="fresh" email="stored@example.com" workflow={{ ...workflow, ...over }} getIdToken={async () => 'admin-token'} />;
    const view = render(panel({ draftRevision: 1 }));
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await screen.findByText('실제 발송 여부 확인 필요');
    view.rerender(panel({ draftRevision: 2 }));
    expect(screen.getByText('실제 발송 여부 확인 필요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
    // 서버가 보냈다고 적으면 그것을 보인다
    view.rerender(panel({ draftRevision: 2, deliveryStatus: 'sent' }));
    expect(screen.queryByText('실제 발송 여부 확인 필요')).toBeNull();
  });

  it('옛 초안이 보이는 목록에서 "보냈음"을 눌러도, 실제로 보낸 초안의 번호로 끝난 것이 된다', async () => {
    const panel = (over: object) => <InquiryResponsePanel inquiryId="rev" email="stored@example.com" workflow={{ ...workflow, draftRevision: 1, ...over }} getIdToken={async () => 'admin-token'} />;
    // 1번이 보이는 목록에서 2번 초안을 만들어 바로 보낸다
    vi.mocked(fetch).mockImplementation((async () => response(200, { ok: true, code: 'DRAFT_READY', workflow: { ...workflow, draftRevision: 2 } })) as never);
    const view = render(panel({}));
    fireEvent.click(screen.getByRole('button', { name: /초안.*(만들|생성)|다시 (만들|생성)/ }));
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    vi.mocked(fetch).mockImplementation((async () => response(202, { ok: false, code: 'OUTCOME_UNKNOWN' })) as never);
    await waitFor(() => expect(screen.getByRole('button', { name: /고객 이메일 발송/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await screen.findByText('실제 발송 여부 확인 필요');
    view.unmount();
    // 아직 1번인 목록에서 다시 열어 보냈다고 적는다
    const next = render(panel({}));
    vi.mocked(fetch).mockImplementation((async () => response(200, { ok: true, code: 'SENT_CONFIRMED', workflow: { ...workflow, draftRevision: 2, deliveryStatus: 'sent' } })) as never);
    fireEvent.click(screen.getByRole('button', { name: '실제 발송됨' }));
    await waitFor(() => expect(screen.queryByText('실제 발송 여부 확인 필요')).toBeNull());
    // 보내기 직전의 2번 기록이 뒤늦게 와도 다시 보내기를 내지 않는다
    next.rerender(panel({ draftRevision: 2 }));
    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
    next.rerender(panel({ draftRevision: 3 }));
    expect(screen.getByRole('button', { name: /고객 이메일 발송/ })).toBeEnabled();
  });

  it('앞 초안의 "보냄"이 뒤늦게 와도, 갔는지 모르는 새 답장을 보냈다고 하지 않는다', async () => {
    const panel = (over: object) => <InquiryResponsePanel inquiryId="late" email="stored@example.com" workflow={{ ...workflow, draftRevision: 2, ...over }} getIdToken={async () => 'admin-token'} />;
    vi.mocked(fetch).mockImplementation((async () => { throw new TypeError('Failed to fetch'); }) as never);
    const view = render(panel({}));
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await screen.findByText('실제 발송 여부 확인 필요');
    view.rerender(panel({ draftRevision: 1, deliveryStatus: 'sent' }));
    expect(screen.getByText('실제 발송 여부 확인 필요')).toBeInTheDocument();
    view.rerender(panel({}));
    expect(screen.getByText('실제 발송 여부 확인 필요')).toBeInTheDocument();
    // 초안이 아직 없는 옛 목록에서도 결과를 적을 단추가 있다
    view.rerender(panel({ draftRevision: 0, draftSubject: '', draftBody: '' }));
    expect(screen.getByRole('button', { name: '실제 발송됨' })).toBeInTheDocument();
    // 그 초안의 "보냄"이 오면 끝난다
    view.rerender(panel({ deliveryStatus: 'sent' }));
    expect(screen.queryByText('실제 발송 여부 확인 필요')).toBeNull();
  });

  it('앞 초안의 "보냄"이 온 채로 "안 갔다"고 정하면, 답변 완료가 아니라 새 초안을 다시 보낼 수 있다', async () => {
    const panel = (over: object) => <InquiryResponsePanel inquiryId="late2" email="stored@example.com" workflow={{ ...workflow, draftRevision: 2, ...over }} getIdToken={async () => 'admin-token'} />;
    vi.mocked(fetch).mockImplementation((async () => { throw new TypeError('Failed to fetch'); }) as never);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const view = render(panel({}));
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await screen.findByText('실제 발송 여부 확인 필요');
    view.rerender(panel({ draftRevision: 1, deliveryStatus: 'sent', draftBody: '앞 답장' }));
    expect(screen.queryByDisplayValue('앞 답장')).toBeNull(); // 뒤로 간 목록을 따라가지 않는다
    let answer: (value: unknown) => void = () => undefined;
    vi.mocked(fetch).mockImplementation((() => new Promise((next) => { answer = next; })) as never);
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
    fireEvent.click(screen.getByRole('button', { name: '실제 발송 안 됨' }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(1));
    expect(screen.queryByText('답변 완료')).toBeNull(); // 묻는 동안에도
    answer(response(409, { ok: false, code: 'NOT_OUTCOME_UNKNOWN', workflow: { ...workflow, draftRevision: 2, deliveryStatus: 'not_sent', draftBody: '새 답장' } }));
    await screen.findByText(/보내지 않은 것으로 확인했습니다/);
    expect(screen.getByDisplayValue('새 답장')).toBeInTheDocument();
    expect(screen.queryByText('답변 완료')).toBeNull();
    expect(screen.getByRole('button', { name: /고객 이메일 발송/ })).toBeEnabled();
    now.mockRestore();
    // 목록이 새로 오기 전에 닫았다 열어도 앞 초안의 '보냄'으로 돌아가지 않는다
    view.unmount();
    render(panel({ draftRevision: 1, deliveryStatus: 'sent', draftBody: '앞 답장' }));
    expect(screen.getByDisplayValue('새 답장')).toBeInTheDocument();
    expect(screen.queryByText('답변 완료')).toBeNull();
  });

  it('"안 갔다"고 정한 뒤에 앞 초안의 "보냄"이 와도 답변 완료로 돌아가지 않고, 고치던 글도 그대로다', async () => {
    const panel = (over: object) => <InquiryResponsePanel inquiryId="late3" email="stored@example.com" workflow={{ ...workflow, draftRevision: 2, draftBody: '9시에 가요', ...over }} getIdToken={async () => 'admin-token'} />;
    vi.mocked(fetch).mockImplementation((async () => { throw new TypeError('Failed to fetch'); }) as never);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const view = render(panel({}));
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await screen.findByText('실제 발송 여부 확인 필요');
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
    vi.mocked(fetch).mockImplementation((async () => response(409, { ok: false, code: 'NOT_OUTCOME_UNKNOWN', workflow: { ...workflow, draftRevision: 2, draftBody: '9시에 가요', deliveryStatus: 'not_sent' } })) as never);
    fireEvent.click(screen.getByRole('button', { name: '실제 발송 안 됨' }));
    await screen.findByText(/보내지 않은 것으로 확인했습니다/);
    fireEvent.change(screen.getByDisplayValue('9시에 가요'), { target: { value: '10시에 가요' } });
    view.rerender(panel({ draftRevision: 1, deliveryStatus: 'sent', draftBody: '앞 답장' }));
    expect(screen.queryByText('답변 완료')).toBeNull();
    expect(screen.getByDisplayValue('10시에 가요')).toBeInTheDocument();
    view.rerender(panel({ deliveryStatus: 'not_sent' }));
    expect(screen.getByDisplayValue('10시에 가요')).toBeInTheDocument();
    // 진짜로 새 초안이 오면 그것을 보인다
    view.rerender(panel({ draftRevision: 3, draftBody: '셋째 답장' }));
    expect(screen.getByDisplayValue('셋째 답장')).toBeInTheDocument();
    now.mockRestore();
  });

  it('닫았다 열거나 같은 초안의 상태만 바뀌어도 고치던 글이 남고, 새 초안이면 버린다', () => {
    const panel = (over: object) => <InquiryResponsePanel inquiryId="edit" email="stored@example.com" workflow={{ ...workflow, draftRevision: 2, draftBody: '9시에 가요', ...over }} getIdToken={async () => 'admin-token'} />;
    const view = render(panel({}));
    fireEvent.change(screen.getByDisplayValue('9시에 가요'), { target: { value: '10시에 가요' } });
    view.unmount();
    const again = render(panel({}));
    expect(screen.getByDisplayValue('10시에 가요')).toBeInTheDocument();
    again.rerender(panel({ deliveryStatus: 'outcome_unknown' }));
    again.rerender(panel({ deliveryStatus: 'not_sent' }));
    expect(screen.getByDisplayValue('10시에 가요')).toBeInTheDocument();
    again.rerender(panel({ draftRevision: 3, draftBody: '셋째 답장' }));
    expect(screen.getByDisplayValue('셋째 답장')).toBeInTheDocument();
  });

  it('다른 기기에서 원문 그대로 보냈으면, 여기서 고치다 만 글을 보낸 글처럼 보이지 않는다', () => {
    const panel = (over: object) => <InquiryResponsePanel inquiryId="other" email="stored@example.com" workflow={{ ...workflow, draftRevision: 2, draftBody: '9시에 가요', ...over }} getIdToken={async () => 'admin-token'} />;
    const view = render(panel({}));
    fireEvent.change(screen.getByDisplayValue('9시에 가요'), { target: { value: '10시에 가요' } });
    view.unmount();
    render(panel({ deliveryStatus: 'sent' }));
    expect(screen.getByDisplayValue('9시에 가요')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('10시에 가요')).toBeNull();
  });

  it('짧은 화면: 보내는 사이 초안이 바뀌면 "보낼까요?"를 닫고 새 글부터 보인다', async () => {
    render(<InquiryResponsePanel inquiryId="stale" email="stored@example.com" short={{ onBack: () => undefined }} workflow={{ ...workflow, draftRevision: 2 }} getIdToken={async () => 'admin-token'} />);
    vi.mocked(fetch).mockImplementation((async () => response(409, { ok: false, code: 'STALE_DRAFT', workflow: { ...workflow, draftRevision: 3, draftBody: '셋째 답장', deliveryStatus: 'not_sent' } })) as never);
    fireEvent.click(screen.getByRole('button', { name: '보내기' }));
    fireEvent.click(screen.getByRole('button', { name: '네, 보내기' }));
    expect(await screen.findByDisplayValue('셋째 답장')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '네, 보내기' })).toBeNull();
  });

  it('이미 사라진 칸의 늦은 답이 와도, 뒤이어 온 새 초안을 보인다', async () => {
    const panel = (over: object) => <InquiryResponsePanel inquiryId="ghost" email="stored@example.com" workflow={{ ...workflow, draftRevision: 1, ...over }} getIdToken={async () => 'admin-token'} />;
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    let answer: (value: unknown) => void = () => undefined;
    vi.mocked(fetch).mockImplementation((() => new Promise((next) => { answer = next; })) as never);
    const view = render(panel({}));
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    view.rerender(panel({ deliveryStatus: 'sent' }));
    const second = { ...workflow, draftRevision: 2, draftBody: '둘째 답장', deliveryStatus: 'not_sent' };
    answer(response(409, { ok: false, code: 'STALE_DRAFT', workflow: second }));
    // 목록이 아직 앞 초안이어도, 서버가 준 더 새 초안을 바로 보인다
    expect(await screen.findByDisplayValue('둘째 답장')).toBeInTheDocument();
    expect(screen.queryByText('답변 완료')).toBeNull();
    view.rerender(panel(second));
    expect(screen.getByDisplayValue('둘째 답장')).toBeInTheDocument();
    expect(screen.queryByText('답변 완료')).toBeNull();
  });

  it('짧은 화면: "안 갔어요" 뒤에는 "보낼까요?"가 아니라 보낼 글부터 다시 보인다', async () => {
    render(<InquiryResponsePanel inquiryId="sure" email="stored@example.com" short={{ onBack: () => undefined }} workflow={{ ...workflow, draftRevision: 2 }} getIdToken={async () => 'admin-token'} />);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(fetch).mockImplementation((async () => { throw new TypeError('Failed to fetch'); }) as never);
    fireEvent.click(screen.getByRole('button', { name: '보내기' }));
    fireEvent.click(screen.getByRole('button', { name: '네, 보내기' }));
    const no = await screen.findByRole('button', { name: '안 갔어요' });
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
    vi.mocked(fetch).mockImplementation((async () => response(409, { ok: false, code: 'NOT_OUTCOME_UNKNOWN', workflow: { ...workflow, draftRevision: 3, draftBody: '못 본 새 글', deliveryStatus: 'not_sent' } })) as never);
    fireEvent.click(no);
    expect(await screen.findByDisplayValue('못 본 새 글')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '네, 보내기' })).toBeNull();
    expect(screen.getByRole('button', { name: '보내기' })).toBeEnabled();
    now.mockRestore();
  });

  const card = (id: string, over: object = {}, props: object = {}) => <InquiryResponsePanel inquiryId={id} email="stored@example.com" workflow={{ ...workflow, draftRevision: 2, draftBody: '9시에 가요', ...over }} getIdToken={async () => 'admin-token'} {...props} />;
  const typed = (body = '10시에 가요') => fireEvent.change(screen.getByDisplayValue('9시에 가요'), { target: { value: body } });

  it('문의를 완전히 닫았다 다시 연 뒤에 온 늦은 답도, 새 초안이면 지금 창에 보인다', async () => {
    let answer: (value: unknown) => void = () => undefined;
    vi.mocked(fetch).mockImplementation((() => new Promise((next) => { answer = next; })) as never);
    const view = render(card('reopened', { draftRevision: 1 }));
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    view.unmount();
    render(card('reopened', { draftRevision: 1, deliveryStatus: 'sent' }));
    expect(screen.getByText('답변 완료')).toBeInTheDocument();
    answer(response(409, { ok: false, code: 'STALE_DRAFT', workflow: { ...workflow, draftRevision: 2, draftBody: '둘째 답장', deliveryStatus: 'not_sent' } }));
    expect(await screen.findByDisplayValue('둘째 답장')).toBeInTheDocument();
    expect(screen.queryByText('답변 완료')).toBeNull();
    expect(screen.getByRole('button', { name: /고객 이메일 발송/ })).toBeEnabled();
  });

  it('메일로 못 보내는 문의라고 서버가 원문을 돌려줘도 고친 글이 남고, 닫았다 열어도 남는다', async () => {
    const back = { ...workflow, draftRevision: 2, draftBody: '9시에 가요', deliveryStatus: 'manual_required' };
    vi.mocked(fetch).mockImplementation((async () => response(422, { ok: false, code: 'MANUAL_REQUIRED', workflow: back })) as never);
    const view = render(card('manual'));
    typed();
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    expect(await screen.findByRole('button', { name: /외부 메일·직접 답변 완료/ })).toBeInTheDocument();
    expect(screen.getByDisplayValue('10시에 가요')).toBeInTheDocument();
    view.unmount();
    render(card('manual', back));
    expect(screen.getByDisplayValue('10시에 가요')).toBeInTheDocument();
  });

  it('밖에서 답했다고 적어도 고친 글이 남고, 보낸 글과 다를 수 있다고 말한다', async () => {
    vi.mocked(fetch).mockImplementation((async () => response(200, { ok: true, code: 'MANUAL_SENT_CONFIRMED', workflow: { ...workflow, draftRevision: 2, draftBody: '9시에 가요', deliveryStatus: 'sent' } })) as never);
    const view = render(card('outside', { deliveryStatus: 'manual_required' }));
    typed();
    fireEvent.click(screen.getByRole('button', { name: /외부 메일·직접 답변 완료/ }));
    expect(await screen.findByText('답변 완료')).toBeInTheDocument();
    expect(screen.getByDisplayValue('10시에 가요')).toBeDisabled();
    expect(screen.getByText(/실제로 보낸 글과 다를 수 있어요/)).toBeInTheDocument();
    view.unmount();
    render(card('outside', { deliveryStatus: 'sent' }, { short: { onBack: () => undefined } }));
    expect(screen.getByDisplayValue('10시에 가요')).toBeInTheDocument();
    expect(screen.getByText(/실제로 보낸 글과 다를 수 있어요/)).toBeInTheDocument();
  });

  it('"안 갔다"고 정했을 때 서버가 같은 원문을 돌려줘도 고친 글이 남는다', async () => {
    vi.mocked(fetch).mockImplementation((async () => { throw new TypeError('Failed to fetch'); }) as never);
    render(card('nope'));
    typed();
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await screen.findByText('실제 발송 여부 확인 필요');
    expect(screen.getByDisplayValue('10시에 가요')).toBeInTheDocument();
    vi.mocked(fetch).mockImplementation((async () => response(200, { ok: true, code: 'NOT_SENT_CONFIRMED', workflow: { ...workflow, draftRevision: 2, draftBody: '9시에 가요', deliveryStatus: 'not_sent' } })) as never);
    fireEvent.click(screen.getByRole('button', { name: '실제 발송 안 됨' }));
    await screen.findByText(/실제 발송되지 않은 것으로 기록했습니다/);
    expect(screen.getByDisplayValue('10시에 가요')).toBeEnabled();
  });

  it('보내는 동안에는 제목과 글을 고칠 수 없고, 결과만 와도 요청에 담은 글을 보낸 글로 보인다', async () => {
    let answer: (value: unknown) => void = () => undefined;
    vi.mocked(fetch).mockImplementation((() => new Promise((next) => { answer = next; })) as never);
    const view = render(card('typing'));
    typed();
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.getByLabelText('이메일 제목')).toBeDisabled();
    expect(screen.getByLabelText('고객에게 보낼 내용')).toBeDisabled();
    answer(response(200, { ok: true, code: 'SENT' }));
    expect(await screen.findByText('답변 완료')).toBeInTheDocument();
    expect(screen.getByDisplayValue('10시에 가요')).toBeInTheDocument();
    expect(screen.queryByText(/다를 수 있어요/)).toBeNull();
    // 목록이 아직 '안 보냄'인 채로 다시 열어도 같은 글이다
    view.unmount();
    render(card('typing'));
    expect(screen.getByText('답변 완료')).toBeInTheDocument();
    expect(screen.getByDisplayValue('10시에 가요')).toBeDisabled();
  });

  it('앞서 승인한 글이 남아 있어도, 이번에 고쳐 보낸 글을 보인다', async () => {
    vi.mocked(fetch).mockImplementation((async () => response(200, { ok: true, code: 'SENT' })) as never);
    render(card('approved', { reviewStatus: 'approved', approvedRevision: 2, approvedSubject: '앞 제목', approvedBody: '9시에 가요' }));
    typed();
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    expect(await screen.findByText('답변 완료')).toBeInTheDocument();
    expect(screen.getByDisplayValue('10시에 가요')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('9시에 가요')).toBeNull();
  });

  it('다른 기기에서 이미 보냈다면 여기서 고친 글을 보낸 글로 보이지 않는다', async () => {
    vi.mocked(fetch).mockImplementation((async () => response(200, { ok: true, code: 'ALREADY_SENT' })) as never);
    render(card('already'));
    typed();
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    expect(await screen.findByText('답변 완료')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('10시에 가요')).toBeNull();
    expect(screen.getByText(/실제로 보낸 글과 다를 수 있어요/)).toBeInTheDocument();
  });

  it('글을 다 지워도 쓰는 칸이 남는다', () => {
    render(<InquiryResponsePanel inquiryId="blank" email="stored@example.com" workflow={{ ...workflow, draftRevision: 1, draftBody: '지울 글' }} getIdToken={async () => 'admin-token'} />);
    fireEvent.change(screen.getByDisplayValue('지울 글'), { target: { value: '' } });
    expect(screen.getByLabelText('고객에게 보낼 내용')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /고객 이메일 발송/ })).toBeDisabled();
  });

  it('앞 답장을 보낸 뒤 새로 쓴 초안은 보낼 수 있다', async () => {
    vi.mocked(fetch).mockImplementation((async () => response(200, { ok: true, code: 'SENT' })) as never);
    const panel = (revision: number) => <InquiryResponsePanel inquiryId="next" email="stored@example.com" workflow={{ ...workflow, draftRevision: revision }} getIdToken={async () => 'admin-token'} />;
    const view = render(panel(2));
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull());
    view.rerender(panel(3));
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('admin-inquiry-response'))).toHaveLength(2));
  });

  it('"보냈음"을 적었는지 답이 깨져 있으면 답변 완료라고 하지 않는다', async () => {
    vi.mocked(fetch).mockImplementation((async () => response(200, {})) as never);
    render(<InquiryResponsePanel inquiryId="broken" email="stored@example.com" workflow={{ ...workflow, deliveryStatus: 'outcome_unknown' }} getIdToken={async () => 'admin-token'} />);
    fireEvent.click(screen.getByRole('button', { name: '실제 발송됨' }));
    await screen.findByText(/적혔는지 답을 못 받았습니다/);
    expect(screen.getByText('실제 발송 여부 확인 필요')).toBeInTheDocument();
  });

  it('보낸 답장은 목록이 옛것인 채로 다시 열어도 또 보낼 수 없다', async () => {
    vi.mocked(fetch).mockImplementation((async () => response(200, { ok: true, code: 'SENT' })) as never);
    const panel = () => render(<InquiryResponsePanel inquiryId="sent" email="stored@example.com" workflow={workflow} getIdToken={async () => 'admin-token'} />);
    panel();
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull());
    cleanup();
    panel();
    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
  });

  it('보내는 중에 칸을 닫았다 열면 아직 보내는 중이고, 같은 답장이 또 나가지 않는다', async () => {
    vi.mocked(fetch).mockImplementation((() => new Promise(() => undefined)) as never);
    const panel = () => render(<InquiryResponsePanel inquiryId="slow" email="stored@example.com" workflow={workflow} getIdToken={async () => 'admin-token'} />);
    panel();
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('admin-inquiry-response'))).toHaveLength(1));
    cleanup();
    panel();
    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
  });

  it('보내기도 전에 막힌 것(로그인, 저장소)은 다시 보낼 수 있다', async () => {
    vi.mocked(fetch).mockResolvedValue(response(503, { ok: false, code: 'FIRESTORE_UNAVAILABLE' }));
    render(<InquiryResponsePanel inquiryId="db" email="stored@example.com" workflow={workflow} getIdToken={async () => 'admin-token'} />);
    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /고객 이메일 발송/ })).toBeEnabled();
  });

  it('자동 발송 불가 응답의 workflow도 즉시 반영해 수동 완료 경로로 전환한다', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(response(422, {
      ok: false,
      code: 'MANUAL_REQUIRED',
      workflow: { ...workflow, deliveryStatus: 'manual_required' },
    }));

    render(
      <InquiryResponsePanel
        inquiryId="invalid-email"
        email="invalid-email-value"
        workflow={workflow}
        getIdToken={async () => 'admin-token'}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /고객 이메일 발송/ }));

    expect(await screen.findByText(/자동 이메일을 사용할 수 없습니다/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /외부 메일·직접 답변 완료/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
  });

  it('이메일 없는 문의는 자동 발송 대신 전화·WhatsApp 완료 확인만 제공한다', () => {
    render(
      <InquiryResponsePanel
        inquiryId="phone-only"
        workflow={{ ...workflow, deliveryStatus: 'manual_required' }}
        getIdToken={async () => 'admin-token'}
      />,
    );

    expect(screen.queryByRole('button', { name: /고객 이메일 발송/ })).toBeNull();
    expect(screen.getByRole('button', { name: /전화·WhatsApp 답변 완료/ })).toBeInTheDocument();
  });

  it('이메일 없는 새 문의도 AI 초안을 만들 수 있다', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(response(200, {
      ok: true,
      code: 'DRAFT_READY',
      workflow: {
        ...workflow,
        deliveryStatus: 'manual_required',
      },
    }));

    render(
      <InquiryResponsePanel
        inquiryId="phone-only-new"
        getIdToken={async () => 'admin-token'}
      />,
    );

    const generateButton = screen.getByRole('button', { name: '답변 초안 만들기' });
    expect(generateButton).toBeEnabled();
    fireEvent.click(generateButton);

    expect(await screen.findByDisplayValue('Your CocoTrip inquiry')).toBeEnabled();
    expect(screen.getByRole('button', { name: /전화·WhatsApp 답변 완료/ })).toBeInTheDocument();
  });

  it('SMTP 결과 불명은 자동 재시도 버튼 없이 보낸편지함 확인 선택지를 보여준다', () => {
    render(
      <InquiryResponsePanel
        inquiryId="unknown-1"
        email="stored@example.com"
        workflow={{ ...workflow, deliveryStatus: 'outcome_unknown' }}
        getIdToken={async () => 'admin-token'}
      />,
    );

    expect(screen.getByText(/중복 발송을 막기 위해 자동 재시도하지 않습니다/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '실제 발송됨' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '실제 발송 안 됨' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /안전 재시도/ })).toBeNull();
  });
});
