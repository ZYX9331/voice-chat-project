import { useState } from "react";
import { useCompatibility } from "@shared/runtime/useCompatibility";

function SlowNetworkBanner() {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  return (
    <div className="compatibility-banner soft">
      <div className="compatibility-banner-head">
        <div className="compatibility-banner-title">当前网络较慢</div>
        <button
          type="button"
          className="compatibility-banner-close"
          onClick={() => setDismissed(true)}
          aria-label="收起网络慢提示"
        >
          收起
        </button>
      </div>
      <div className="compatibility-banner-copy">
        建议等待音频和历史加载完成后再继续操作，避免重复点击或重复提交。
      </div>
    </div>
  );
}

function MicrophoneErrorBanner({ message }: { message: string }) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  return (
    <div className="compatibility-banner warning">
      <div className="compatibility-banner-head">
        <div className="compatibility-banner-title">麦克风不可用</div>
        <button
          type="button"
          className="compatibility-banner-close"
          onClick={() => setDismissed(true)}
          aria-label="收起麦克风告警"
        >
          收起
        </button>
      </div>
      <div className="compatibility-banner-copy">{message}</div>
    </div>
  );
}

export default function CompatibilityBanners() {
  const {
    audioAutoplayBlocked,
    coarsePointer,
    dismissAudioAutoplayBlocked,
    isOnline,
    microphoneError,
    microphonePermitted,
    networkQuality,
    requestMicrophone,
    shouldSuggestLandscape,
    unlockAudio,
  } = useCompatibility();
  const showSlowNetwork = isOnline && networkQuality === "slow";
  const showAudioUnlock = coarsePointer && audioAutoplayBlocked;
  const showMicPrompt = coarsePointer && isOnline && !microphonePermitted;
  const showMicError =
    coarsePointer && isOnline && !microphonePermitted && microphoneError != null;
  const hideBanners =
    typeof document !== "undefined" &&
    document.body.dataset.hideCompatibilityBanners === "true";

  if (
    hideBanners ||
    (!shouldSuggestLandscape &&
      !showSlowNetwork &&
      isOnline &&
      !showAudioUnlock &&
      !showMicPrompt &&
      !showMicError)
  ) {
    return null;
  }

  return (
    <div className="compatibility-banner-stack" aria-live="polite">
      {!isOnline ? (
        <div className="compatibility-banner warning">
          <div className="compatibility-banner-title">网络已断开</div>
          <div className="compatibility-banner-copy">
            当前处于离线状态。页面还能保留本地界面，但接口、历史同步和音频请求会失败。
          </div>
        </div>
      ) : null}

      {showSlowNetwork ? <SlowNetworkBanner /> : null}

      {shouldSuggestLandscape ? (
        <div className="compatibility-banner neutral">
          <div className="compatibility-banner-title">建议横屏使用</div>
          <div className="compatibility-banner-copy">
            当前已锁定桌面布局。切到横屏时，页面会更接近 PC 端的显示比例。
          </div>
        </div>
      ) : null}

      {showAudioUnlock ? (
        <div className="compatibility-banner action">
          <div>
            <div className="compatibility-banner-title">音频播放需要一次手势授权</div>
            <div className="compatibility-banner-copy">
              平板浏览器拦截了自动播放。点一下下方按钮后，后续语音播放会更稳定。
            </div>
          </div>
          <div className="compatibility-banner-actions">
            <button
              type="button"
              onClick={() => {
                void unlockAudio();
              }}
            >
              启用音频
            </button>
            <button type="button" className="ghost" onClick={dismissAudioAutoplayBlocked}>
              关闭提示
            </button>
          </div>
        </div>
      ) : null}

      {showMicError && microphoneError ? <MicrophoneErrorBanner message={microphoneError} /> : null}

      {showMicPrompt && !showMicError ? (
        <div className="compatibility-banner action">
          <div>
            <div className="compatibility-banner-title">需要麦克风权限</div>
            <div className="compatibility-banner-copy">
              语音测试需要访问麦克风。点击下方按钮后，浏览器会弹出权限请求。
            </div>
          </div>
          <div className="compatibility-banner-actions">
            <button
              type="button"
              onClick={() => {
                void requestMicrophone();
              }}
            >
              授权麦克风
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
