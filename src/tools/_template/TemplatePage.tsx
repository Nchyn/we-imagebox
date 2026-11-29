import type { ToolPageProps } from '../types';

export default function TemplatePage({ setStatus }: ToolPageProps) {
  setStatus('新功能 · 就绪');
  return <div className="tb-surface"><div className="tb-surface__body">新功能</div></div>;
}
