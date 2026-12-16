import { useEffect } from 'react';
import { STUD_PITCH } from './catalog/partsCatalog';
import { InspectorPanel } from './components/InspectorPanel';
import { LeftSidebar } from './components/LeftSidebar';
import { MotionTimeline } from './components/MotionTimeline';
import { PartContextMenu } from './components/PartContextMenu';
import { StatusBar } from './components/StatusBar';
import { Toolbar } from './components/Toolbar';
import { CadViewport } from './scene/CadViewport';
import { useCadStore } from './store/useCadStore';

export function App() {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA')
      ) {
        return;
      }

      const state = useCadStore.getState();
      const key = e.key.toLowerCase();
      const isGhostActive = state.toolMode === 'place' || state.movingInstanceId !== null;

      if ((e.metaKey || e.ctrlKey) && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          state.redo();
        } else {
          state.undo();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && key === 'd') {
        e.preventDefault();
        state.duplicateSelectedPart();
        return;
      }

      if (e.key === ' ') {
        e.preventDefault();
        state.togglePlay();
        return;
      }

      if (e.key === 'Escape') {
        if (state.dragTarget) {
          state.cancelKinematicDrag();
        } else if (state.contextMenu) {
          state.closeContextMenu();
        } else if (state.movingInstanceId) {
          state.cancelMovingPart();
        } else if (state.toolMode === 'joint') {
          state.cancelJoint();
        } else {
          state.setToolMode('select');
        }
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedInstanceId) {
        e.preventDefault();
        state.deletePart(state.selectedInstanceId);
        return;
      }

      if (e.key === 'Tab' && isGhostActive) {
        e.preventDefault();
        state.cyclePlacementConnector();
        return;
      }

      if (key === 'j') {
        e.preventDefault();
        state.openJointTool();
        return;
      }

      if (key === 'm' && !state.movingInstanceId && state.selectedInstanceId) {
        e.preventDefault();
        state.startMovingPart(state.selectedInstanceId);
        return;
      }

      if (key === 'd' && !e.metaKey && !e.ctrlKey && state.selectedInstanceId) {
        e.preventDefault();
        state.duplicateSelectedPart();
        return;
      }

      if (key === 'f') {
        if (isGhostActive) {
          e.preventDefault();
          state.togglePlacementFlip();
        } else if (state.selectedInstanceId) {
          const sel = state.parts[state.selectedInstanceId];
          if (sel?.parentConnection) {
            e.preventDefault();
            state.updateParentConnection(
              sel.instanceId,
              { flipped: !sel.parentConnection.flipped },
              true,
            );
          }
        }
        return;
      }

      let rotateDeg = 0;
      if (e.key === 'ArrowLeft') rotateDeg = e.shiftKey ? 15 : 90;
      else if (e.key === 'ArrowRight') rotateDeg = e.shiftKey ? -15 : -90;
      else if (key === 'q') rotateDeg = e.shiftKey ? 1 : 15;
      else if (key === 'e') rotateDeg = e.shiftKey ? -1 : -15;
      else if (key === 'r') rotateDeg = 90;

      if (rotateDeg !== 0) {
        e.preventDefault();
        const deltaRad = (rotateDeg * Math.PI) / 180;
        if (isGhostActive) {
          state.rotatePlacement(deltaRad);
        } else if (state.selectedInstanceId) {
          const sel = state.parts[state.selectedInstanceId];
          if (sel?.parentConnection) {
            state.updateParentConnection(
              sel.instanceId,
              { angleOffset: sel.parentConnection.angleOffset + deltaRad },
              true,
            );
          }
        }
        return;
      }

      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const deltaMm = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 4 : STUD_PITCH);
        if (isGhostActive) {
          state.slidePlacement(deltaMm);
        } else if (state.selectedInstanceId) {
          const sel = state.parts[state.selectedInstanceId];
          if (sel?.parentConnection) {
            state.updateParentConnection(
              sel.instanceId,
              { slideOffset: sel.parentConnection.slideOffset + deltaMm },
              true,
            );
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      <Toolbar />
      <main className="flex-1 flex min-h-0 overflow-hidden relative">
        <LeftSidebar />
        <CadViewport />
        <InspectorPanel />
      </main>
      <MotionTimeline />
      <StatusBar />
      <PartContextMenu />
    </div>
  );
}

export default App;
