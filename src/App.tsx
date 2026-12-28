import { useEffect } from 'react';
import { snapSlideOffsetMm } from './engine/kinematicsSolver';
import { InspectorPanel } from './components/InspectorPanel';
import { LeftSidebar } from './components/LeftSidebar';
import { MotionTimeline } from './components/MotionTimeline';
import { MotorControlPanel } from './components/MotorControlPanel';
import { PartBuilderModal } from './components/PartBuilderModal';
import { PartContextMenu } from './components/PartContextMenu';
import { RenderModal } from './components/RenderModal';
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

      if ((e.metaKey || e.ctrlKey) && key === 'c') {
        e.preventDefault();
        state.copySelectedParts();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && key === 'v') {
        e.preventDefault();
        state.pasteCopiedParts();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && key === 'd') {
        e.preventDefault();
        state.duplicateSelectedPart();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && key === 'a') {
        e.preventDefault();
        state.setSelectedParts(Object.keys(state.parts));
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
        } else if (state.groupDrag) {
          state.cancelGroupDrag();
        } else if (state.contextMenu) {
          state.closeContextMenu();
        } else if (state.movingInstanceId) {
          state.cancelMovingPart();
        } else if (state.toolMode === 'joint') {
          state.cancelJoint();
        } else if (state.activeSubmodelId) {
          state.exitSubmodel();
        } else {
          state.setToolMode('select');
          state.selectPart(null);
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && key === 'g') {
        if (state.selectedInstanceIds.length >= 2) {
          e.preventDefault();
          state.createSubmodel(state.selectedInstanceIds);
        }
        return;
      }

      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        (state.selectedInstanceIds.length > 0 || state.selectedInstanceId)
      ) {
        e.preventDefault();
        if (state.selectedInstanceIds.length > 1) {
          state.deleteSelectedParts();
        } else if (state.selectedInstanceId) {
          state.deletePart(state.selectedInstanceId);
        }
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

      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const dir = e.key === 'ArrowUp' ? 1 : -1;
        const stepMm = 0.5;
        if (isGhostActive) {
          const targetSlide = snapSlideOffsetMm(state.placeSlideOffset + dir * stepMm, {
            stepMm: 4,
            fine: true,
          });
          state.slidePlacement(targetSlide - state.placeSlideOffset);
        } else if (state.selectedInstanceId) {
          const sel = state.parts[state.selectedInstanceId];
          if (sel?.parentConnection) {
            const targetSlide = snapSlideOffsetMm(
              sel.parentConnection.slideOffset + dir * stepMm,
              { stepMm: 4, fine: true },
            );
            state.updateParentConnection(
              sel.instanceId,
              { slideOffset: targetSlide },
              true,
            );
          }
        }
        return;
      }

      let rotateSpec: { axis: 'X' | 'Y' | 'Z'; deg: number } | null = null;
      if (e.key === 'ArrowLeft') rotateSpec = { axis: 'Y', deg: e.shiftKey ? 15 : 90 };
      else if (e.key === 'ArrowRight') rotateSpec = { axis: 'Y', deg: e.shiftKey ? -15 : -90 };
      else if (e.key === 'ArrowUp') rotateSpec = { axis: 'X', deg: e.shiftKey ? 15 : 90 };
      else if (e.key === 'ArrowDown') rotateSpec = { axis: 'X', deg: e.shiftKey ? -15 : -90 };
      else if (key === 'q') rotateSpec = { axis: 'Z', deg: e.shiftKey ? 1 : 15 };
      else if (key === 'e') rotateSpec = { axis: 'Z', deg: e.shiftKey ? -1 : -15 };
      else if (key === 'r') rotateSpec = { axis: 'Z', deg: 90 };

      if (rotateSpec) {
        e.preventDefault();
        const deltaRad = (rotateSpec.deg * Math.PI) / 180;
        if (isGhostActive) {
          state.rotatePlacementAxis(rotateSpec.axis, deltaRad);
          if (rotateSpec.axis === 'Y') {
            useCadStore.setState((s) => ({
              placeAngleOffset: s.placeAngleOffset + deltaRad,
            }));
          }
        } else if (state.selectedInstanceIds.length > 1) {
          state.rotateSelectedParts(rotateSpec.axis, deltaRad, true);
        } else if (state.selectedInstanceId) {
          const sel = state.parts[state.selectedInstanceId];
          if (!sel?.parentConnection) {
            state.rotateSelectedParts(rotateSpec.axis, deltaRad, true);
          } else if (rotateSpec.axis === 'X') {
            state.rotateSelectedParts('X', deltaRad, true);
          } else {
            state.updateParentConnection(
              sel.instanceId,
              { angleOffset: sel.parentConnection.angleOffset + deltaRad },
              true,
            );
          }
        }
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="h-screen w-screen flex flex-col bg-white text-neutral-900 overflow-hidden">
      <Toolbar />
      <main className="flex-1 flex min-h-0 overflow-hidden relative">
        <LeftSidebar />
        <CadViewport />
        <InspectorPanel />
      </main>
      <MotionTimeline />
      <StatusBar />
      <PartContextMenu />
      <MotorControlPanel />
      <RenderModal />
      {import.meta.env.DEV && <PartBuilderModal />}
    </div>
  );
}

export default App;
