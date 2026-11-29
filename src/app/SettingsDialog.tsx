import { useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Radio,
  RadioGroup,
  Tab,
  TabList,
  MessageBar,
  MessageBarBody,
  Divider,
} from '@fluentui/react-components';
import { ArrowSyncRegular } from '@fluentui/react-icons';
import {
  loadBridgeAddress,
  saveBridgeAddress,
} from '../core/settings';
import type { ThemePreference } from '../core/settings';
import type { BridgeContextValue } from './BridgeProvider';

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  preference: ThemePreference;
  onPreferenceChange: (value: ThemePreference) => void;
  bridge: BridgeContextValue;
}

type TabValue = 'appearance' | 'bridge' | 'about';

export function SettingsDialog({
  open,
  onClose,
  preference,
  onPreferenceChange,
  bridge,
}: SettingsDialogProps) {
  const [tab, setTab] = useState<TabValue>('appearance');
  const [address, setAddress] = useState(() => loadBridgeAddress());

  useEffect(() => {
    if (open) {
      setAddress(loadBridgeAddress());
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(_, data) => !data.open && onClose()} modalType="modal">
      <DialogSurface style={{ maxWidth: 720 }}>
        <DialogBody>
          <DialogTitle>设置</DialogTitle>
          <DialogContent>
            <TabList
              selectedValue={tab}
              onTabSelect={(_, data) => setTab(data.value as TabValue)}
              vertical
              style={{ float: 'left', width: 148, marginRight: 20 }}
            >
              <Tab value="appearance">外观</Tab>
              <Tab value="bridge">本地服务</Tab>
              <Tab value="about">关于</Tab>
            </TabList>

            <div style={{ minHeight: 320 }}>
              {tab === 'appearance' && (
                <Section title="主题" description="选择界面配色。跟随系统会随 Windows 的浅色/深色设置自动切换。">
                  <RadioGroup
                    value={preference}
                    onChange={(_, data) => onPreferenceChange(data.value as ThemePreference)}
                  >
                    <Radio value="system" label="跟随系统" />
                    <Radio value="light" label="浅色" />
                    <Radio value="dark" label="深色" />
                  </RadioGroup>
                </Section>
              )}

{tab === 'bridge' && (
                <div className="tb-stack">
                  <Section
                    title="本地剪贴板服务"
                    description="可选的桌面组件，用于把压缩结果直接放到文件剪贴板。未运行时所有其他功能不受影响。"
                  >
                    <div className="tb-row">
                      <span
                        className="tb-bridge-dot"
                        data-state={
                          bridge.state === 'online'
                            ? 'online'
                            : bridge.state === 'checking'
                              ? 'checking'
                              : 'offline'
                        }
                      />
                      <span>
                        {bridge.state === 'online'
                          ? `已连接 · ${bridge.connection?.baseUrl}`
                          : bridge.state === 'checking'
                            ? '正在检测 48731–48735 端口…'
                            : '未检测到服务'}
                      </span>
                      <Button
                        appearance="subtle"
                        size="small"
                        icon={<ArrowSyncRegular />}
                        onClick={() => void bridge.refresh()}
                      >
                        重新检测
                      </Button>
                    </div>
                  </Section>
                  <Field
                    label="手动指定地址"
                    hint="留空则自动扫描 127.0.0.1 的 48731–48735。仅接受本机回环地址。"
                  >
                    <Input
                      value={address}
                      placeholder="http://127.0.0.1:48731"
                      onChange={(_, data) => setAddress(data.value)}
                      onBlur={() => saveBridgeAddress(address.trim())}
                    />
                  </Field>
                  <MessageBar intent="warning">
                    <MessageBarBody>
                      需要在客户端中选择「可信来源」并授权当前站点。页面不会保存任何访问令牌。
                    </MessageBarBody>
                  </MessageBar>
                </div>
              )}

              {tab === 'about' && (
                <div className="tb-stack">
                  <Section title="工具箱" description="本地优先的图像与数据工具集合，所有处理都在浏览器内完成。">
                    <div className="tb-muted">
                      版本 0.1.0 · 三个工具：批量图片压缩、图片拼接、素材信息卡片。
                    </div>
                  </Section>
                  <Divider />
                  <Section title="键盘快捷键" description="全局可用，输入框内不触发。">
                    <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
                      <li>
                        <code>Ctrl+B</code> 折叠 / 展开左侧边栏
                      </li>
                      <li>
                        <code>Alt+1…9</code> 切换到第 N 个功能
                      </li>
                      <li>
                        <code>Esc</code> 关闭浮层、抽屉或预览
                      </li>
                    </ul>
                  </Section>
                  <Section title="隐私" description="无遥测、无上传。素材仅在本机内存中处理。">
                    <div className="tb-muted">
                      旧版页面中的统计脚本未迁移；本地服务只在可选的剪贴板功能中被动调用。
                    </div>
                  </Section>
                </div>
              )}
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" onClick={onClose}>
              完成
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ fontWeight: 'var(--fontWeightSemibold)', marginBottom: 2 }}>{title}</div>
      <div
        style={{
          color: 'var(--colorNeutralForeground3)',
          fontSize: 'var(--fontSizeBase200)',
          marginBottom: 10,
          lineHeight: 1.5,
        }}
      >
        {description}
      </div>
      {children}
    </div>
  );
}
