import { useEffect, useRef, useState, type PointerEvent } from 'react';

type Props = {
  infantry: boolean;
  aimed: boolean;
  weapon: string;
  fireStatus: string;
  stance: 'stand' | 'crouch' | 'prone';
  canEnter: boolean;
  canRepair: boolean;
  repairing: boolean;
  smokeStatus: string;
  canSmoke: boolean;
  shellLabel?: string;
  canSwitchAmmo?: boolean;
  onMove: (keys: string[]) => void;
  onFire: (held: boolean) => void;
  onAim: () => void;
  onZoomStep: (direction: number) => void;
  onWeapon: () => void;
  onView: () => void;
  onProne: () => void;
  onJump: () => void;
  onRepair: () => void;
  onSmoke: () => void;
  onSwitchAmmo?: () => void;
  onVehicle: () => void;
};

export function TouchBattleControls({
  infantry, aimed, weapon, fireStatus, stance, canEnter, canRepair, repairing, smokeStatus, canSmoke, shellLabel, canSwitchAmmo,
  onMove, onFire, onAim, onZoomStep, onWeapon, onView, onProne, onJump, onRepair, onSmoke, onSwitchAmmo, onVehicle,
}: Props) {
  const stick = useRef<HTMLDivElement>(null);
  const movePointer = useRef<number | null>(null);
  const firePointer = useRef<number | null>(null);
  const moveKeys = useRef<string[]>([]);
  const [sprint, setSprint] = useState(false);
  const [firing, setFiring] = useState(false);

  useEffect(() => {
    const reset = () => {
      movePointer.current = null;
      firePointer.current = null;
      moveKeys.current = [];
      stick.current?.style.removeProperty('--stick-x');
      stick.current?.style.removeProperty('--stick-y');
      onMove([]);
      onFire(false);
    };
    const resetOnBlur = () => {
      reset();
      setFiring(false);
      setSprint(false);
    };
    const onVisibility = () => { if (document.hidden) resetOnBlur(); };
    window.addEventListener('blur', resetOnBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', resetOnBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      reset();
    };
  }, [onFire, onMove]);

  useEffect(() => {
    if (!infantry) {
      setSprint(false);
      onMove(moveKeys.current);
    }
  }, [infantry, onMove]);

  function publishMove(keys: string[], running = sprint) {
    moveKeys.current = keys;
    onMove(infantry && running ? [...keys, 'ShiftLeft'] : keys);
  }

  function updateStick(event: PointerEvent<HTMLDivElement>) {
    if (movePointer.current !== event.pointerId) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const dx = event.clientX - (bounds.left + bounds.width / 2);
    const dy = event.clientY - (bounds.top + bounds.height / 2);
    const radius = bounds.width * 0.31;
    const travel = Math.max(1, Math.hypot(dx, dy) / radius);
    const x = dx / travel;
    const y = dy / travel;
    event.currentTarget.style.setProperty('--stick-x', `${x}px`);
    event.currentTarget.style.setProperty('--stick-y', `${y}px`);
    const keys: string[] = [];
    const deadZone = radius * 0.3;
    if (y < -deadZone) keys.push('KeyW');
    if (y > deadZone) keys.push('KeyS');
    if (x < -deadZone) keys.push('KeyA');
    if (x > deadZone) keys.push('KeyD');
    publishMove(keys);
  }

  function releaseStick(event: PointerEvent<HTMLDivElement>) {
    if (movePointer.current !== event.pointerId) return;
    movePointer.current = null;
    event.currentTarget.style.removeProperty('--stick-x');
    event.currentTarget.style.removeProperty('--stick-y');
    publishMove([]);
  }

  function releaseFire(event: PointerEvent<HTMLButtonElement>) {
    if (firePointer.current !== event.pointerId) return;
    firePointer.current = null;
    setFiring(false);
    onFire(false);
  }

  return (
    <div className="touch-battle-controls">
      <div className="touch-movement">
        {infantry && (
          <button type="button" className="touch-control" aria-pressed={sprint} onClick={() => {
            setSprint(!sprint);
            publishMove(moveKeys.current, !sprint);
          }}>Sprint</button>
        )}
        <div
          ref={stick}
          role="group"
          aria-label="Movement joystick"
          className="touch-stick"
          onPointerDown={(event) => {
            if (event.button !== 0 || movePointer.current !== null) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            movePointer.current = event.pointerId;
            updateStick(event);
          }}
          onPointerMove={updateStick}
          onPointerUp={releaseStick}
          onPointerCancel={releaseStick}
          onLostPointerCapture={releaseStick}
        >
          <span className="touch-stick-thumb" aria-hidden="true">Move</span>
        </div>
      </div>
      <div className="touch-actions" role="group" aria-label="Battle actions">
        <button type="button" className="touch-control touch-fire" aria-pressed={firing}
          onPointerDown={(event) => {
            if (event.button !== 0 || firePointer.current !== null) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            firePointer.current = event.pointerId;
            setFiring(true);
            onFire(true);
          }}
          onPointerUp={releaseFire} onPointerCancel={releaseFire} onLostPointerCapture={releaseFire}
          onClick={(event) => {
            if (event.detail === 0 && firePointer.current === null) {
              onFire(true);
              onFire(false);
            }
          }}
          aria-label="Fire" aria-description={fireStatus}
        >Fire <small aria-hidden="true">{fireStatus}</small></button>
        <button type="button" className="touch-control" aria-pressed={aimed} onClick={onAim}>Aim</button>
        <button type="button" className="touch-control" aria-label={`Switch weapon. Current weapon: ${weapon}`} onClick={onWeapon}>{weapon}</button>
        <button type="button" className="touch-control" disabled={!canEnter} onClick={onVehicle}>{infantry ? 'Enter' : 'Exit'}</button>
        <button type="button" className="touch-control" disabled={!canRepair} aria-pressed={repairing} onClick={onRepair}>{repairing ? 'Cancel' : 'Repair'}</button>
        <button type="button" className="touch-control" aria-pressed={infantry ? stance === 'crouch' : undefined} onClick={onView}>{infantry ? 'Crouch' : 'View'}</button>
        {infantry ? (
          <>
            <button type="button" className="touch-control" aria-pressed={stance === 'prone'} onClick={onProne}>Prone</button>
            <button type="button" className="touch-control" onClick={onJump}>Jump</button>
          </>
        ) : (
          <>
            <button type="button" className="touch-control" disabled={!canSmoke} onClick={onSmoke}>
              Smoke <small>{smokeStatus}</small>
            </button>
            <button type="button" className="touch-control" disabled={!canSwitchAmmo} onClick={onSwitchAmmo}>
              Ammo <small>{shellLabel ?? 'AP'}</small>
            </button>
            <button type="button" className="touch-control" aria-label="Zoom in" onClick={() => onZoomStep(-1)}>Zoom +</button>
            <button type="button" className="touch-control" aria-label="Zoom out" onClick={() => onZoomStep(1)}>Zoom −</button>
          </>
        )}
      </div>
    </div>
  );
}
