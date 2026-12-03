import { useDesktopStore } from '../../../store/useDesktopStore';
import { audioChannels, useCompactFieldAudioSettings } from './audioSettings';

function VolumeSlider({ label, value, onChange }: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="audio-slider">
      <span className="setting-label">
        {label}
        <b aria-hidden="true">{value}%</b>
      </span>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={value}
        aria-valuetext={`${value}%`}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
      />
    </label>
  );
}

export function VolumeSettings() {
  const masterVolume = useDesktopStore((state) => state.appVolumes['compact-field'] ?? 100);
  const setAppVolume = useDesktopStore((state) => state.setAppVolume);
  const { volumes, setVolume } = useCompactFieldAudioSettings();

  return (
    <div className="audio-sliders">
      <VolumeSlider label="Master volume" value={masterVolume} onChange={(value) => setAppVolume('compact-field', value)} />
      {audioChannels.map(([channel, label]) => (
        <VolumeSlider key={channel} label={label} value={volumes[channel]} onChange={(value) => setVolume(channel, value)} />
      ))}
    </div>
  );
}
