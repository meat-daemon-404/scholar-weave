export interface ServiceIssue {
  label: string;
  until?: number;
}

export function issueFor(status: number, code?: unknown, retry?: unknown): ServiceIssue {
  if (code === 'model_access')
    return { label: '当前通道无此模型的使用权限，请切换已授权的模型或联系维护者' };
  const limited = status === 429 || code === 'provider_limit' || code === 'workspace_limit';
  const seconds = Number(retry);
  const wait =
    Number.isFinite(seconds) && seconds > 0
      ? Math.min(86400, Math.ceil(seconds))
      : limited
        ? 60
        : 0;
  const label = limited
    ? code === 'workspace_limit'
      ? '共享通道请求过多'
      : '模型服务限流'
    : code === 'configuration' || status === 401 || status === 403
      ? '模型配置不可用，请检查连接设置'
      : status === 504 || code === 'timeout'
        ? '模型响应超时'
        : code === 'incomplete_stream'
          ? '模型输出中断，已丢弃不完整草稿'
          : status === 413
            ? '请求过长，请减少所选文献或缩短问题'
            : status === 0
              ? '网络连接中断'
              : '模型服务暂不可用';
  return { label, until: wait ? Date.now() + wait * 1000 : undefined };
}

export function explainIssue(issue: ServiceIssue) {
  const time = issue.until
    ? new Date(issue.until).toLocaleTimeString('zh-CN', { hour12: false })
    : '';
  return issue.label + (time ? '，' + time + ' 后可手动重试' : '') + '。';
}
