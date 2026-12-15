// Only these bounded labels can reach the CLI and project history. Do not
// forward a provider error, the summarization prompt or a partial response.
export class LocalSummaryError extends Error {}

export function checkLocalSummary(response: {
  isApiErrorMessage?: boolean
  apiError?: unknown
  message:{stop_reason?: string|null; usage?:{output_tokens?:number}}
}) {
  // A streaming provider can append a synthetic max_output_tokens error
  // after the last assistant message. Handle both forms.
  if (response.message.stop_reason === 'max_tokens' || response.apiError === 'max_output_tokens') {
    const tokens = response.message.usage?.output_tokens
    throw new LocalSummaryError('요약 출력 상한 도달' + (tokens ? ' · ' + tokens.toLocaleString('en-US') + '토큰' : ''))
  }
  if (response.isApiErrorMessage) throw new LocalSummaryError('요약 모델 요청 실패')
  if (response.message.stop_reason !== 'end_turn') throw new LocalSummaryError('요약 응답 미완료')
}

export function summaryFailure(error:unknown) {
  if (error instanceof Error && error.name === 'TimeoutError') return '요약 요청 시간 초과'
  return error instanceof LocalSummaryError ? error.message : '요약 생성 또는 적용 실패'
}
