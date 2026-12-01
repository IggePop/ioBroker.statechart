import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    applyEdgeChanges,
    applyNodeChanges,
    Background,
    ConnectionMode,
    Controls,
    MarkerType,
    MiniMap,
    Panel,
    ReactFlow,
    ReactFlowProvider,
    useConnection,
    useReactFlow,
} from "@xyflow/react";
import type { OnConnect, OnEdgesChange, OnNodeDrag, OnNodesChange } from "@xyflow/react";
import {
    Box,
    Divider,
    GlobalStyles,
    IconButton,
    ListItemIcon,
    ListItemText,
    Menu,
    MenuItem,
    Tab,
    Tabs,
    Toolbar,
    Tooltip,
} from "@mui/material";
import {
    AddBoxOutlined as AddStateIcon,
    AlignHorizontalCenter as AlignCenterXIcon,
    AlignHorizontalLeft as AlignLeftIcon,
    AlignHorizontalRight as AlignRightIcon,
    AlignVerticalBottom as AlignBottomIcon,
    AlignVerticalCenter as AlignCenterYIcon,
    AlignVerticalTop as AlignTopIcon,
    ViewColumn as DistributeXIcon,
    ViewStream as DistributeYIcon,
    Code as CodeIcon,
    Check as CheckIcon,
    ContentCopy as CopyIcon,
    ContentCut as CutIcon,
    ContentPaste as PasteIcon,
    DeleteOutline as DeleteIcon,
    FileDownload as ExportIcon,
    FitScreen as FitViewIcon,
    Height as SameHeightIcon,
    Functions as FunctionIcon,
    DataObject as VariablesIcon,
    GridOff as GridOffIcon,
    GridOn as GridOnIcon,
    History as HistoryIcon,
    ImageOutlined as ImageIcon,
    Tune as PropertiesIcon,
    MonitorHeartOutlined as LiveIcon,
    StickyNote2Outlined as NoteIcon,
    Pause as PauseIcon,
    PlayArrow as StartIcon,
    Redo as RedoIcon,
    Save as SaveIcon,
    Science as SimulationIcon,
    Undo as UndoIcon,
    VisibilityOutlined as ViewIcon,
} from "@mui/icons-material";
import { I18n } from "@iobroker/adapter-react-v5";
import type { AdminConnection, IobTheme } from "@iobroker/adapter-react-v5";
import { useEditHistory } from "../edit-history";
import { ELEMENT_STYLES } from "../element-style";
import type { ChartBackup } from "../backups";
import type { ElementColor } from "../element-style";

import StateNode from "./StateNode";
import FunctionNode from "./FunctionNode";
import NoteNode from "./NoteNode";
import TransitionEdge from "./TransitionEdge";
import PropertiesPanel from "./PropertiesPanel";
import ResizablePanel from "./ResizablePanel";
import SymbolsEditor from "./SymbolsEditor";
import GeneratedCodeDialog from "./GeneratedCodeDialog";
import HistoryPanel from "./HistoryPanel";
import LiveValuesPanel from "./LiveValuesPanel";
import SimulationBar from "./SimulationBar";
import type { HistoryEntry, SimulationStatus } from "../../../src/lib/chart-runtime";
import { generateChartCode } from "../../../src/lib/chart-codegen";
import { createExport } from "../../../src/lib/chart-model";
import type {
    Chart,
    ChartFunction,
    ChartNote,
    ChartState,
    ChartTransition,
    EdgeAnchor,
} from "../../../src/lib/chart-model";
import type { EdgeEnd } from "./TransitionEdge";
import { downloadJson, downloadUrl } from "../download";
import { getImageFrame, renderImage } from "../image-export";
import { translateDiagnostic } from "./CodeEditor";
import { addProblem } from "./ProblemBadge";
import type { ProblemList } from "./ProblemBadge";
import {
    chartToFlow,
    copySelection,
    createId,
    DEFAULT_FUNCTION_HEIGHT,
    DEFAULT_FUNCTION_WIDTH,
    DEFAULT_NOTE_HEIGHT,
    DEFAULT_NOTE_WIDTH,
    DEFAULT_STATE_HEIGHT,
    DEFAULT_STATE_WIDTH,
    alignRects,
    findDropParent,
    flowToChart,
    getExclusiveParentIds,
    getDisabledNodeIds,
    getNestingDepths,
    getExecutionOrder,
    getInitialStateIds,
    isDescendantNode,
    matchSizes,
    updateSelectionOrder,
    pasteClipboard,
    reparentNodes,
} from "../flow-model";
import type {
    Alignment,
    ChartFlowNode,
    ClipboardContent,
    Rect,
    SelectionOrder,
    SizeMatch,
    TransitionFlowEdge,
} from "../flow-model";
import { getLabelStackOffsets, getParallelOffsets, isValidAnchor, keepAnchor } from "../floating-edges";
import { getDeclarations, validateChart } from "../../../src/lib/chart-validation";
import { findSymbolUsages } from "../../../src/lib/chart-analysis";
import type { SymbolUsage } from "../../../src/lib/chart-analysis";

// defined outside the component, so React Flow does not re-create them on every render
const nodeTypes = { state: StateNode, function: FunctionNode, note: NoteNode };
const edgeTypes = { transition: TransitionEdge };
const markerEnd = { type: MarkerType.ArrowClosed, width: 18, height: 18 };

/**
 * Copied elements, outside the component so they can be pasted into another chart as well
 */
let clipboard: ClipboardContent | null = null;

/** Distance of pasted elements from the copied ones */
const PASTE_OFFSET = 30;

/** How long a taken transition is highlighted */
const FLASH_MS = 1500;

/** Key in the browser storage: if the live values are shown on the canvas */
const SHOW_LIVE_KEY = "statechart.showLiveValues";

/** Key in the browser storage: if states, function blocks and notes snap to the grid */
const SNAP_TO_GRID_KEY = "statechart.snapToGrid";

/** Key in the browser storage: if the dots of the background are shown */
const SHOW_GRID_KEY = "statechart.showGrid";

/** Key in the browser storage: if the minimap at the bottom right is shown */
const SHOW_MINIMAP_KEY = "statechart.showMinimap";

/** Key in the browser storage: if the zoom buttons at the bottom left are shown */
const SHOW_ZOOM_KEY = "statechart.showZoomButtons";

/** Distance of the dots of the background, the states snap to them */
const GRID_SIZE = 20;

/** Zooming to show the whole chart does not enlarge small charts beyond their normal size */
const FIT_VIEW_OPTIONS = { maxZoom: 1 };

/**
 * @param key Key in the browser storage
 * @returns the stored setting, true if there is none, e.g. the first time
 */
function loadSetting(key: string): boolean {
    try {
        return window.localStorage.getItem(key) !== "false";
    } catch {
        return true;
    }
}

/**
 * @param key Key in the browser storage
 * @param value The setting
 */
function saveSetting(key: string, value: boolean): void {
    try {
        window.localStorage.setItem(key, String(value));
    } catch {
        // only a convenience
    }
}

/** The entries of the menu for aligning the selected nodes */
const ALIGNMENTS: { alignment: Alignment; title: string; icon: React.ReactNode }[] = [
    { alignment: "left", title: "Align left", icon: <AlignLeftIcon fontSize="small" /> },
    { alignment: "centerX", title: "Align centers horizontally", icon: <AlignCenterXIcon fontSize="small" /> },
    { alignment: "right", title: "Align right", icon: <AlignRightIcon fontSize="small" /> },
    { alignment: "top", title: "Align top", icon: <AlignTopIcon fontSize="small" /> },
    { alignment: "centerY", title: "Align centers vertically", icon: <AlignCenterYIcon fontSize="small" /> },
    { alignment: "bottom", title: "Align bottom", icon: <AlignBottomIcon fontSize="small" /> },
    { alignment: "distributeX", title: "Distribute horizontally", icon: <DistributeXIcon fontSize="small" /> },
    { alignment: "distributeY", title: "Distribute vertically", icon: <DistributeYIcon fontSize="small" /> },
];

/** The entries of the menu "View": what the canvas shows besides the chart */
const VIEW_OPTIONS: { option: "grid" | "minimap" | "zoom"; title: string }[] = [
    { option: "grid", title: "Show the grid" },
    { option: "minimap", title: "Show the minimap" },
    { option: "zoom", title: "Show the zoom buttons" },
];

/** The entries of the menu for giving the selected nodes the same size, below the alignments */
const SIZE_MATCHES: { match: SizeMatch; title: string; icon: React.ReactNode }[] = [
    // the arrow of the height icon turned sideways
    {
        match: "width",
        title: "Same width",
        icon: (
            <SameHeightIcon
                sx={{ rotate: "90deg" }}
                fontSize="small"
            />
        ),
    },
    { match: "height", title: "Same height", icon: <SameHeightIcon fontSize="small" /> },
];

/**
 * A button of the toolbar: only an icon, the title is shown as tooltip
 *
 * @param props Component properties
 * @param props.title Shown as tooltip
 * @param props.icon The icon of the button
 * @param props.onClick Called when the button is clicked
 * @param props.disabled If the button is disabled
 * @param props.color Color of the icon
 * @param props.hoverColor Color of the icon while the pointer is over it, e.g. red for deleting
 */
function ToolButton({
    title,
    icon,
    onClick,
    disabled,
    color = "default",
    hoverColor,
}: {
    title: string;
    icon: React.ReactNode;
    onClick: () => void;
    disabled?: boolean;
    color?: "default" | ElementColor;
    hoverColor?: "error";
}): React.JSX.Element {
    return (
        <Tooltip title={title}>
            {/* disabled buttons get no mouse events, the span shows the tooltip anyway */}
            <span>
                <IconButton
                    size="small"
                    color={color}
                    disabled={disabled}
                    onClick={onClick}
                    aria-label={title}
                    sx={hoverColor ? { "&:hover": { color: `${hoverColor}.main` } } : undefined}
                >
                    {icon}
                </IconButton>
            </span>
        </Tooltip>
    );
}

/**
 * Separates the groups of buttons in the toolbar
 */
function ToolDivider(): React.JSX.Element {
    return (
        <Divider
            orientation="vertical"
            flexItem
            sx={{ mx: 0.5 }}
        />
    );
}

/**
 * @param target Target of a keyboard event
 * @returns true for text fields and code editors, which handle the keyboard shortcuts themselves
 */
function isTextInput(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) {
        return false;
    }
    return (
        ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
        (target instanceof HTMLElement && target.isContentEditable) ||
        !!target.closest(".cm-editor")
    );
}

interface ChartEditorProps {
    /** ID of the chart (last part of the object ID) */
    chartId: string;
    /** The saved chart */
    chart: Chart;
    /** IDs of the currently active states */
    activeIds: string[];
    /** Current values of the variables, empty if the chart does not run */
    liveValues: Record<string, any>;
    /** when the values were published last: for a paused chart, the time of its frozen state */
    liveValuesTs?: number | null;
    /** Starts and transitions of the running chart, null while they are loaded */
    chartHistory: HistoryEntry[] | null;
    /** If the chart runs as simulation */
    simulating: boolean;
    /** Status of the simulation, null if none runs or it is not known yet */
    simulationStatus: SimulationStatus | null;
    /** Sends a command of the simulation to the adapter, e.g. "simulationStart" */
    onSimulate: (command: string, message?: Record<string, any>) => void;
    onClearHistory: () => void;
    /** Pauses the running chart in the adapter, or starts the paused one (like the buttons in the list of charts) */
    onTogglePaused: () => void;
    onSave: (chart: Chart) => Promise<void>;
    /** Shows an error, e.g. if the image of the chart cannot be created */
    onError: (message: string) => void;
    /** The former versions of the chart, newest first, see backups.ts */
    backups: ChartBackup[];
    /** Called when the editor gets or loses unsaved changes */
    onChangedChange?: (changed: boolean) => void;
    /** Set to a function which saves the chart */
    saveRef?: { current: (() => Promise<void>) | null };
    socket: AdminConnection;
    theme: IobTheme;
}

type Shortcut = "undo" | "redo" | "copy" | "cut" | "paste" | "save";

function ChartEditorInner({
    chartId,
    chart: savedChart,
    activeIds,
    liveValues,
    liveValuesTs = null,
    chartHistory,
    simulating,
    simulationStatus,
    onSimulate,
    onClearHistory,
    onTogglePaused,
    onSave,
    onError,
    backups,
    onChangedChange,
    saveRef,
    socket,
    theme,
}: ChartEditorProps): React.JSX.Element {
    const reactFlow = useReactFlow<ChartFlowNode, TransitionFlowEdge>();
    /** a new transition is dragged: the points of all states are shown, see the global styles */
    const connecting = useConnection(connection => connection.inProgress);
    /** chart level properties (name, symbols, initial state, ...), states and transitions live in nodes/edges */
    const [chart, setChart] = useState(savedChart);
    const [nodes, setNodes] = useState(() => chartToFlow(savedChart).nodes);
    const [edges, setEdges] = useState(() => chartToFlow(savedChart).edges);
    const history = useEditHistory({ chart, nodes, edges }, document => {
        // selected elements of the past would show their (old) properties, so the selection is cleared
        setChart(document.chart);
        setNodes(document.nodes.map(n => ({ ...n, selected: false })));
        setEdges(document.edges.map(e => ({ ...e, selected: false })));
    });
    const { record, changed } = history;
    /** how often the clipboard was pasted, each time a bit further away */
    const pasteCount = useRef(0);
    /** the clipboard is no state, this re-renders the editor (to enable the paste button) when it is filled */
    const [hasClipboard, setHasClipboard] = useState(!!clipboard);
    const [saving, setSaving] = useState(false);
    const [panelTab, setPanelTab] = useState("properties");
    /** the code generated from the current (maybe unsaved) chart, null if the dialog is closed */
    const [generatedCode, setGeneratedCode] = useState<string | null>(null);
    /** state into which the dragged state would be moved when it is dropped */
    const [dropTarget, setDropTarget] = useState<string | null>(null);
    const [showLive, setShowLive] = useState(() => loadSetting(SHOW_LIVE_KEY));
    const [snapToGrid, setSnapToGrid] = useState(() => loadSetting(SNAP_TO_GRID_KEY));
    const toggleSnapToGrid = (): void => {
        saveSetting(SNAP_TO_GRID_KEY, !snapToGrid);
        setSnapToGrid(!snapToGrid);
    };
    /** what the canvas shows besides the chart, see the menu "View"; remembered by the browser */
    const [view, setView] = useState(() => ({
        grid: loadSetting(SHOW_GRID_KEY),
        minimap: loadSetting(SHOW_MINIMAP_KEY),
        zoom: loadSetting(SHOW_ZOOM_KEY),
    }));
    const showGrid = view.grid;
    const toggleView = (option: keyof typeof view): void => {
        const value = !view[option];
        saveSetting({ grid: SHOW_GRID_KEY, minimap: SHOW_MINIMAP_KEY, zoom: SHOW_ZOOM_KEY }[option], value);
        setView({ ...view, [option]: value });
    };
    /** the button which opened the menu "View" */
    const [viewMenu, setViewMenu] = useState<HTMLElement | null>(null);
    const viewButton = useRef<HTMLSpanElement>(null);
    /** IDs of the states and transitions where the simulation stops, they are not stored in the chart */
    const [breakpoints, setBreakpoints] = useState<ReadonlySet<string>>(new Set());
    /** transitions which were just taken by the running chart, they are highlighted for a moment */
    const [flashing, setFlashing] = useState<ReadonlySet<string>>(new Set());
    /** time of the newest history entry already seen, null until the history is loaded */
    const lastSeen = useRef<number | null>(null);

    useEffect(() => {
        if (!chartHistory) {
            return;
        }
        const newest = chartHistory.reduce((max, e) => Math.max(max, e.ts), lastSeen.current ?? 0);
        if (lastSeen.current === null) {
            // the history from before the editor was opened is not animated
            lastSeen.current = newest;
            return;
        }
        const since = lastSeen.current;
        lastSeen.current = newest;
        const ids = chartHistory.filter(e => e.ts > since && e.transition).map(e => e.transition as string);
        if (!ids.length) {
            return;
        }
        setFlashing(current => new Set([...current, ...ids]));
        // not cancelled by a newer history, the transitions must not stay highlighted
        setTimeout(() => setFlashing(current => new Set([...current].filter(id => !ids.includes(id)))), FLASH_MS);
    }, [chartHistory]);

    /**
     * Absolute position and size of a node, as currently shown by React Flow
     */
    const getRect = useCallback(
        (id: string): Rect | null => {
            const node = reactFlow.getInternalNode(id);
            if (!node) {
                return null;
            }
            return {
                ...node.internals.positionAbsolute,
                width: node.measured.width ?? node.width ?? 0,
                height: node.measured.height ?? node.height ?? 0,
            };
        },
        [reactFlow],
    );

    /** The button which opened the menu for aligning the selected nodes */
    const [alignMenu, setAlignMenu] = useState<HTMLElement | null>(null);
    const alignButton = useRef<HTMLSpanElement>(null);
    /** Contains React Flow, used to create an image of the chart */
    const flowBox = useRef<HTMLDivElement>(null);

    /**
     * Aligns or distributes the selected nodes. Their absolute positions are changed, also of nodes inside other
     * selected nodes, and converted back to positions relative to their parents.
     *
     * @param alignment How they are aligned
     */
    const align = (alignment: Alignment): void => {
        setAlignMenu(null);
        const rects = new Map<string, Rect>();
        for (const node of nodes) {
            const rect = node.selected ? getRect(node.id) : null;
            if (rect) {
                rects.set(node.id, rect);
            }
        }
        const moved = alignRects(rects, alignment);
        if (!moved.size) {
            return;
        }
        // the new absolute position of a node, or the current one
        const absolute = (id: string): { x: number; y: number } | null => moved.get(id) ?? getRect(id);
        record();
        setNodes(nds =>
            nds.map(n => {
                const position = moved.get(n.id);
                const parent = n.parentId ? absolute(n.parentId) : { x: 0, y: 0 };
                return position && parent
                    ? { ...n, position: { x: position.x - parent.x, y: position.y - parent.y } }
                    : n;
            }),
        );
    };

    /** The order in which the nodes were selected, for "Same width" and "Same height" */
    const selectionOrder = useRef<SelectionOrder>({ ids: [], first: null });
    const selectedNodeIds = nodes.filter(n => n.selected).map(n => n.id);
    const selectedNodeKey = selectedNodeIds.join("\n");
    useEffect(() => {
        selectionOrder.current = updateSelectionOrder(
            selectionOrder.current,
            selectedNodeKey ? selectedNodeKey.split("\n") : [],
        );
    }, [selectedNodeKey]);

    /**
     * Gives the selected nodes the width or height of the one selected first, or of the largest one if they were
     * selected all at once, e.g. with a rectangle. They keep their top left corners.
     *
     * @param match Which size is made the same
     */
    const matchSize = (match: SizeMatch): void => {
        setAlignMenu(null);
        const rects = new Map<string, Rect>();
        for (const node of nodes) {
            const rect = node.selected ? getRect(node.id) : null;
            if (rect) {
                rects.set(node.id, rect);
            }
        }
        const sizes = matchSizes(rects, match, selectionOrder.current.first);
        if (!sizes.size) {
            return;
        }
        record();
        setNodes(nds =>
            nds.map(n => {
                const size = sizes.get(n.id);
                return size ? { ...n, width: size.width, height: size.height } : n;
            }),
        );
    };

    const onNodeDrag = useCallback<OnNodeDrag<ChartFlowNode>>(
        (_event, node, dragged) => {
            const target =
                dragged.length === 1 && (node.type === "state" || node.type === "note")
                    ? findDropParent(nodes, node.id, getRect)
                    : null;
            // only show a target if the state/note would really be moved into another parent
            setDropTarget(target !== (node.parentId || null) ? target : null);
        },
        [nodes, getRect],
    );

    const onNodeDragStop = useCallback<OnNodeDrag<ChartFlowNode>>(
        (_event, _node, dragged) => {
            setDropTarget(null);
            setNodes(nds =>
                reparentNodes(
                    nds,
                    dragged.map(n => n.id),
                    getRect,
                ),
            );
        },
        [getRect],
    );

    /**
     * The nodes which are being resized: their rectangle and the anchors of their transitions when resizing started.
     * Positions of the anchors are relative to the length of the side, they are converted so the ends stay in place.
     */
    const resizeStart = useRef(
        new Map<
            string,
            {
                rect: Rect;
                position: { x: number; y: number };
                anchors: Map<string, { source?: EdgeAnchor; target?: EdgeAnchor }>;
            }
        >(),
    );

    /**
     * Keeps the fixed ends of transitions in place while a node is resized
     *
     * @param changes The changes of the nodes, before they are applied
     */
    const keepAnchorsWhileResizing = useCallback(
        (changes: Parameters<OnNodesChange<ChartFlowNode>>[0]): void => {
            const updates: {
                anchors: Map<string, { source?: EdgeAnchor; target?: EdgeAnchor }>;
                before: Rect;
                after: Rect;
            }[] = [];
            for (const change of changes) {
                if (change.type !== "dimensions") {
                    continue;
                }
                if (!change.resizing) {
                    if (change.resizing === false) {
                        resizeStart.current.delete(change.id);
                    }
                    continue;
                }
                let start = resizeStart.current.get(change.id);
                if (!start) {
                    const rect = getRect(change.id);
                    const node = reactFlow.getInternalNode(change.id);
                    if (!rect || !node) {
                        continue;
                    }
                    const anchors = new Map<string, { source?: EdgeAnchor; target?: EdgeAnchor }>();
                    for (const edge of reactFlow.getEdges()) {
                        const transition = edge.data?.transition;
                        const source =
                            edge.source === change.id && isValidAnchor(transition?.sourceAnchor)
                                ? transition.sourceAnchor
                                : undefined;
                        const target =
                            edge.target === change.id && isValidAnchor(transition?.targetAnchor)
                                ? transition.targetAnchor
                                : undefined;
                        if (source || target) {
                            anchors.set(edge.id, { source, target });
                        }
                    }
                    start = { rect, position: { ...node.position }, anchors };
                    resizeStart.current.set(change.id, start);
                }
                if (!start.anchors.size || !change.dimensions) {
                    continue;
                }
                // resizing at the left or top side also moves the node
                const moved = changes.find(c => c.type === "position" && c.id === change.id);
                const position =
                    (moved?.type === "position" ? moved.position : undefined) ??
                    reactFlow.getInternalNode(change.id)?.position ??
                    start.position;
                updates.push({
                    anchors: start.anchors,
                    before: start.rect,
                    after: {
                        x: start.rect.x + position.x - start.position.x,
                        y: start.rect.y + position.y - start.position.y,
                        width: change.dimensions.width,
                        height: change.dimensions.height,
                    },
                });
            }
            if (!updates.length) {
                return;
            }
            setEdges(eds =>
                eds.map(edge => {
                    let transition = edge.data?.transition;
                    for (const { anchors, before, after } of updates) {
                        const anchor = anchors.get(edge.id);
                        if (anchor && transition) {
                            transition = {
                                ...transition,
                                ...(anchor.source ? { sourceAnchor: keepAnchor(anchor.source, before, after) } : {}),
                                ...(anchor.target ? { targetAnchor: keepAnchor(anchor.target, before, after) } : {}),
                            };
                        }
                    }
                    return transition && transition !== edge.data?.transition
                        ? { ...edge, data: { ...edge.data, transition } }
                        : edge;
                }),
            );
        },
        [getRect, reactFlow],
    );

    const onNodesChange = useCallback<OnNodesChange<ChartFlowNode>>(
        changes => {
            keepAnchorsWhileResizing(changes);
            // selection and measuring are no modifications of the chart
            if (changes.some(c => c.type === "remove")) {
                // removing states also removes their transitions: one step
                record("remove");
            } else if (changes.some(c => c.type === "dimensions" && c.resizing)) {
                record("resize");
            } else if (changes.some(c => c.type === "position" && c.position)) {
                // dragged or moved with the arrow keys, all position changes of a drag are one step
                // (including moving the state into another state when it is dropped)
                record("move");
            }
            setNodes(nds => applyNodeChanges(changes, nds));
        },
        [record, keepAnchorsWhileResizing],
    );

    const onEdgesChange = useCallback<OnEdgesChange<TransitionFlowEdge>>(
        changes => {
            if (changes.some(c => c.type === "remove")) {
                record("remove");
            }
            setEdges(eds => applyEdgeChanges(changes, eds));
        },
        [record],
    );

    const onConnect = useCallback<OnConnect>(
        connection => {
            record();
            setEdges(eds => {
                const id = createId("t", eds);
                const outgoing = eds.filter(e => e.source === connection.source).length;
                return [
                    ...eds.map(e => ({ ...e, selected: false })),
                    {
                        id,
                        type: "transition",
                        source: connection.source,
                        target: connection.target,
                        sourceHandle: connection.sourceHandle,
                        targetHandle: connection.targetHandle,
                        selected: true,
                        data: {
                            transition: {
                                id,
                                source: connection.source,
                                target: connection.target,
                                label: "",
                                priority: outgoing + 1,
                            },
                        },
                    },
                ];
            });
            setNodes(nds => nds.map(n => ({ ...n, selected: false })));
        },
        [record],
    );

    /**
     * Sets or removes a breakpoint of the simulation
     *
     * @param id ID of the state or transition
     */
    const toggleBreakpoint = (id: string): void => {
        const changed = new Set(breakpoints);
        if (!changed.delete(id)) {
            changed.add(id);
        }
        setBreakpoints(changed);
        if (simulating) {
            onSimulate("simulationBreakpoints", { breakpoints: [...changed] });
        }
    };

    // a double click selects the state/transition (first click) and shows its properties
    /** Counts the double clicks on states and transitions, each one expands the collapsed properties panel */
    const [propertiesRequest, setPropertiesRequest] = useState(0);
    const showProperties = useCallback(() => {
        setPanelTab("properties");
        setPropertiesRequest(n => n + 1);
    }, []);

    /** Fixes an end of a transition on the border of its state (dragged in the editor), undefined: automatic */
    const changeAnchor = useCallback(
        (id: string, end: EdgeEnd, anchor: EdgeAnchor | undefined) => {
            // all moves of a drag are one step
            record(`transition:${id}:${end}Anchor`);
            setEdges(eds =>
                eds.map(e =>
                    e.id === id && e.data
                        ? { ...e, data: { ...e.data, transition: { ...e.data.transition, [`${end}Anchor`]: anchor } } }
                        : e,
                ),
            );
        },
        [record],
    );

    /** Moves the label of a transition away from the middle of its arrow, undefined puts it back */
    const moveLabel = useCallback(
        (id: string, offset: { x: number; y: number } | undefined) => {
            record(`transition:${id}:labelOffset`);
            setEdges(eds =>
                eds.map(e =>
                    e.id === id && e.data
                        ? { ...e, data: { ...e.data, transition: { ...e.data.transition, labelOffset: offset } } }
                        : e,
                ),
            );
        },
        [record],
    );

    /** Selects a transition by its label, and shows its properties after a double click */
    const selectByLabel = useCallback(
        (id: string, properties: boolean) => {
            setNodes(nds => nds.map(n => (n.selected ? { ...n, selected: false } : n)));
            setEdges(eds => eds.map(e => (e.selected === (e.id === id) ? e : { ...e, selected: e.id === id })));
            if (properties) {
                showProperties();
            }
        },
        [showProperties],
    );

    /** Moves an end of a transition to another state (its grip was dropped on it) */
    const reconnectTransition = useCallback(
        (id: string, end: EdgeEnd, stateId: string) => {
            record(`transition:${id}:reconnect`);
            setDropTarget(null);
            setEdges(eds => {
                // a new source: the transition is checked after the other transitions of that state
                const priority = eds.filter(e => e.source === stateId && e.id !== id).length + 1;
                return eds.map(e => {
                    if (e.id !== id || !e.data) {
                        return e;
                    }
                    const moved = end === "source" ? { source: stateId } : { target: stateId };
                    const transition = {
                        ...e.data.transition,
                        ...moved,
                        // the end is placed automatically on the new state
                        [`${end}Anchor`]: undefined,
                        ...(end === "source" ? { priority } : {}),
                    };
                    return { ...e, ...moved, data: { ...e.data, transition } };
                });
            });
        },
        [record],
    );

    /**
     * Adds a node in the middle of the visible area and selects it
     *
     * @param create Creates the node at the given position
     * @param idPrefix Prefix of the ID of the new node
     * @returns ID of the new node
     */
    const addNode = (create: (id: string, x: number, y: number) => ChartFlowNode, idPrefix: string): string => {
        record();
        const id = createId(idPrefix, nodes);
        const { x, y } = reactFlow.screenToFlowPosition({ x: window.innerWidth / 3, y: window.innerHeight / 3 });
        setNodes(nds => [
            ...nds.map(n => ({ ...n, selected: false })),
            { ...create(id, Math.round(x), Math.round(y)), selected: true },
        ]);
        setEdges(eds => eds.map(e => ({ ...e, selected: false })));
        setPanelTab("properties");
        return id;
    };

    const addState = (): void => {
        const states = nodes.filter(n => n.type === "state");
        const id = addNode(
            (id, x, y) => ({
                id,
                type: "state",
                position: { x, y },
                width: DEFAULT_STATE_WIDTH,
                height: DEFAULT_STATE_HEIGHT,
                data: { state: { id, name: `${I18n.t("State")} ${states.length + 1}`, x, y } },
            }),
            "s",
        );
        if (!states.some(n => n.id === chart.initial)) {
            setChart(c => ({ ...c, initial: id }));
        }
    };

    const addNote = (): void => {
        addNode(
            (id, x, y) => ({
                id,
                type: "note",
                position: { x, y },
                width: DEFAULT_NOTE_WIDTH,
                height: DEFAULT_NOTE_HEIGHT,
                data: { note: { id, text: "", x, y } },
            }),
            "n",
        );
    };

    const addFunction = (): void => {
        addNode(
            (id, x, y) => ({
                id,
                type: "function",
                position: { x, y },
                width: DEFAULT_FUNCTION_WIDTH,
                height: DEFAULT_FUNCTION_HEIGHT,
                data: { fn: { id, code: "function myFunction(value) {\n    return value;\n}", x, y } },
            }),
            "f",
        );
    };

    const updateChart = (patch: Partial<Chart>): void => {
        // typing in the same field is one step
        record(`chart:${Object.keys(patch).join()}`);
        setChart(c => ({ ...c, ...patch }));
    };

    const updateState = (id: string, patch: Partial<ChartState>): void => {
        record(`state:${id}:${Object.keys(patch).join()}`);
        setNodes(nds =>
            nds.map(n =>
                n.id === id && n.type === "state" ? { ...n, data: { state: { ...n.data.state, ...patch } } } : n,
            ),
        );
    };

    const updateNote = (id: string, patch: Partial<ChartNote>): void => {
        record(`note:${id}:${Object.keys(patch).join()}`);
        setNodes(nds =>
            nds.map(n =>
                n.id === id && n.type === "note" ? { ...n, data: { note: { ...n.data.note, ...patch } } } : n,
            ),
        );
    };

    const updateFunction = (id: string, patch: Partial<ChartFunction>): void => {
        record(`function:${id}:${Object.keys(patch).join()}`);
        setNodes(nds =>
            nds.map(n =>
                n.id === id && n.type === "function" ? { ...n, data: { fn: { ...n.data.fn, ...patch } } } : n,
            ),
        );
    };

    const updateTransition = (id: string, patch: Partial<ChartTransition>): void => {
        record(`transition:${id}:${Object.keys(patch).join()}`);
        setEdges(eds =>
            eds.map(e =>
                e.id === id
                    ? {
                          ...e,
                          data: {
                              ...e.data,
                              transition: { ...e.data?.transition, ...patch, id, source: e.source, target: e.target },
                          },
                      }
                    : e,
            ),
        );
    };

    /**
     * @returns the chart as shown in the editor, including unsaved changes
     */
    const getCurrentChart = (): Chart => {
        const current = flowToChart(chart, nodes, edges);
        const topLevel = current.states.filter(s => !s.parent);
        if (!topLevel.some(s => s.id === current.initial)) {
            current.initial = topLevel[0]?.id;
        }
        return current;
    };

    const exportChart = (): void => downloadJson(`${chartId}.statechart.json`, createExport([getCurrentChart()]));

    /** While the image of the chart is created */
    const [exportingImage, setExportingImage] = useState(false);

    /**
     * Downloads the whole chart as PNG image, also the parts outside of the visible area, as it is shown in the editor
     */
    const exportImage = async (): Promise<void> => {
        const container = flowBox.current;
        const viewport = container?.querySelector<HTMLElement>(".react-flow__viewport");
        if (!container || !viewport) {
            return;
        }
        // the frame of everything which is drawn: states, function blocks, notes, arrows (e.g. loops) and labels
        const elements = container.querySelectorAll(
            ".react-flow__node, .react-flow__edge-path, .react-flow__edgelabel-renderer > *",
        );
        const rects = [...elements].map(element => {
            const r = element.getBoundingClientRect();
            const topLeft = reactFlow.screenToFlowPosition({ x: r.left, y: r.top }, { snapToGrid: false });
            const bottomRight = reactFlow.screenToFlowPosition({ x: r.right, y: r.bottom }, { snapToGrid: false });
            return { x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y };
        });
        const frame = getImageFrame(rects);
        if (!frame) {
            return;
        }
        // the background of the canvas, in the light or dark theme
        const canvas = getComputedStyle(container.querySelector(".react-flow") ?? container).backgroundColor;
        const transparent = !canvas || canvas === "transparent" || canvas === "rgba(0, 0, 0, 0)";
        // selected elements would be highlighted in the image: the selection is removed while the image is created,
        // and restored afterwards. Changing the selection is no change of the chart, so it is not recorded for undo.
        const selectedNodeIds = new Set(nodes.filter(n => n.selected).map(n => n.id));
        const selectedEdgeIds = new Set(edges.filter(e => e.selected).map(e => e.id));
        const hasSelection = selectedNodeIds.size > 0 || selectedEdgeIds.size > 0;
        setExportingImage(true);
        try {
            if (hasSelection) {
                setNodes(nds => nds.map(n => (n.selected ? { ...n, selected: false } : n)));
                setEdges(eds => eds.map(e => (e.selected ? { ...e, selected: false } : e)));
                // wait until the browser has drawn the editor without the selection
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            }
            const image = await renderImage(viewport, frame, transparent ? theme.palette.background.paper : canvas);
            downloadUrl(`${chartId}.png`, image);
        } catch (err) {
            onError(`${I18n.t("Cannot create the image")}: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            if (hasSelection) {
                setNodes(nds => nds.map(n => (selectedNodeIds.has(n.id) ? { ...n, selected: true } : n)));
                setEdges(eds => eds.map(e => (selectedEdgeIds.has(e.id) ? { ...e, selected: true } : e)));
            }
            setExportingImage(false);
        }
    };

    const save = async (): Promise<void> => {
        const newChart = getCurrentChart();
        const version = history.version;
        setSaving(true);
        try {
            await onSave(newChart);
            setChart(c => ({ ...c, initial: newChart.initial }));
            history.markSaved(version);
        } finally {
            setSaving(false);
        }
    };

    const copy = (): boolean => {
        const content = copySelection(nodes, edges, getRect);
        if (content) {
            clipboard = content;
            pasteCount.current = 0;
            setHasClipboard(true);
        }
        return !!content;
    };

    /**
     * Loads a former version of the chart into the editor, as unsaved change which can be undone. Running or paused
     * is kept, it is only changed with the button in the list of charts.
     *
     * @param backup The former version
     */
    const restoreBackup = (backup: Chart): void => {
        record();
        const flow = chartToFlow(backup);
        setChart({ ...backup, enabled: chart.enabled });
        setNodes(flow.nodes);
        setEdges(flow.edges);
    };

    /** Deletes the selected states, function blocks, notes and transitions, like the Delete key */
    const deleteSelection = (): void => {
        void reactFlow.deleteElements({
            nodes: nodes.filter(n => n.selected).map(n => ({ id: n.id })),
            edges: edges.filter(e => e.selected).map(e => ({ id: e.id })),
        });
    };

    const cut = (): void => {
        if (copy()) {
            deleteSelection();
        }
    };

    const paste = (): void => {
        if (!clipboard) {
            return;
        }
        record();
        pasteCount.current++;
        const result = pasteClipboard(clipboard, nodes, edges, PASTE_OFFSET * pasteCount.current);
        setNodes(result.nodes);
        setEdges(result.edges);
        setPanelTab("properties");
    };

    // the keyboard shortcuts call the functions of the current render
    // saves only if there is something to save, like the button
    const saveShortcut = (): void => {
        if (changed && !saving) {
            void save();
        }
    };
    const shortcuts = useRef<Record<Shortcut, () => void>>({
        undo: history.undo,
        redo: history.redo,
        copy,
        cut,
        paste,
        save: saveShortcut,
    });
    // eslint-disable-next-line react-hooks/refs
    shortcuts.current = { undo: history.undo, redo: history.redo, copy, cut, paste, save: saveShortcut };

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent): void => {
            // saving also works while typing in a text field or code editor, instead of the "save page" of the browser
            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
                e.preventDefault();
                shortcuts.current.save();
                return;
            }
            // text fields and code editors have their own undo, copy and paste
            if (!(e.ctrlKey || e.metaKey) || e.altKey || isTextInput(e.target)) {
                return;
            }
            const key = e.key.toLowerCase();
            const keys: Record<string, Shortcut> = { z: "undo", y: "redo", c: "copy", x: "cut", v: "paste" };
            const action = key === "z" && e.shiftKey ? "redo" : !e.shiftKey && keys[key];
            if (action) {
                e.preventDefault();
                shortcuts.current[action]();
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);

    useEffect(() => {
        if (!changed) {
            return undefined;
        }
        // the browser asks before the page is closed or reloaded
        const onBeforeUnload = (e: BeforeUnloadEvent): void => {
            e.preventDefault();
            e.returnValue = "";
        };
        window.addEventListener("beforeunload", onBeforeUnload);
        return () => window.removeEventListener("beforeunload", onBeforeUnload);
    }, [changed]);

    useEffect(() => onChangedChange?.(changed), [changed, onChangedChange]);
    useEffect(() => {
        if (saveRef) {
            saveRef.current = save;
        }
    });

    const selectedNodes = nodes.filter(n => n.selected);
    const selectedEdges = edges.filter(e => e.selected);
    const selectedNode = selectedNodes.length === 1 && !selectedEdges.length ? selectedNodes[0] : null;
    const selectedState = selectedNode?.type === "state" ? selectedNode.data.state : null;
    const selectedFunction = selectedNode?.type === "function" ? selectedNode.data.fn : null;
    const selectedNote = selectedNode?.type === "note" ? selectedNode.data.note : null;
    const selectedTransition =
        selectedEdges.length === 1 && !selectedNodes.length ? selectedEdges[0].data?.transition || null : null;

    // add the information which is not stored in the nodes/edges themselves
    // only the code and the variables matter for the validation, not e.g. the positions which change while dragging
    /** everything the validation and the analysis use, but not the positions */
    const codeSignature = JSON.stringify([
        chart.symbols,
        chart.initial,
        chart.parallel,
        nodes.map(n => {
            if (n.type === "function") {
                return [n.id, n.data.fn.code];
            }
            if (n.type !== "state") {
                // notes have no code
                return null;
            }
            const { entry, during, exit, initial, parallel, order } = n.data.state;
            return [n.id, n.parentId, entry, during, exit, initial, parallel, order];
        }),
        edges.map(e => [e.id, e.source, e.target, e.data?.transition.label, e.data?.transition.priority]),
        edges.map(e => e.data?.transition.reenterParent),
    ]);
    const functionCodes = JSON.stringify(nodes.map(n => (n.type === "function" ? n.data.fn.code : null)));
    const { functions, declarations } = useMemo(() => {
        const fns = nodes.flatMap(n => (n.type === "function" ? [n.data.fn] : []));
        return {
            functions: fns,
            /** names declared in the function blocks, they can be used in all conditions and actions */
            declarations: fns.flatMap(fn => getDeclarations(fn.code)),
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [functionCodes]);

    /**
     * States of inputs and outputs which do not exist in ioBroker, e.g. because of a typing error. Checked shortly
     * after the last change, not on every key press.
     */
    const [missingStates, setMissingStates] = useState<Set<string>>(() => new Set());
    const stateIdsKey = [
        ...new Set(chart.symbols.filter(s => s.scope !== "local" && s.stateId?.trim()).map(s => s.stateId!.trim())),
    ]
        .sort()
        .join("\n");
    useEffect(() => {
        const ids = stateIdsKey ? stateIdsKey.split("\n") : [];
        let cancelled = false;
        const timer = setTimeout(() => {
            void Promise.all(
                ids.map(async id => {
                    try {
                        return (await socket.getObject(id)) ? null : id;
                    } catch {
                        // e.g. no permission: no warning, the adapter checks it as well
                        return null;
                    }
                }),
            ).then(results => {
                if (!cancelled) {
                    setMissingStates(new Set(results.filter((id): id is string => !!id)));
                }
            });
        }, 500);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [stateIdsKey, socket]);

    /** translated problems by state/transition/function ID, and of the variables by name */
    const { problems, symbolProblems: checkedSymbolProblems } = useMemo(() => {
        const byId = new Map<string, ProblemList>();
        const byName = new Map<string, ProblemList>();
        for (const { kind, id, field, diagnostic } of validateChart(flowToChart(chart, nodes, edges))) {
            const prefix = kind === "state" && field ? `${field}: ` : "";
            const message = prefix + translateDiagnostic(diagnostic);
            addProblem(kind === "symbol" ? byName : byId, id, message, diagnostic.severity);
        }
        return { problems: byId, symbolProblems: byName };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [codeSignature]);

    /** the problems of the variables, with the states which do not exist */
    const symbolProblems = useMemo(() => {
        const byName = new Map<string, ProblemList>(
            [...checkedSymbolProblems].map(([name, list]) => [name, { ...list, messages: [...list.messages] }]),
        );
        for (const symbol of chart.symbols) {
            const id = symbol.stateId?.trim();
            if (symbol.scope !== "local" && id && missingStates.has(id)) {
                addProblem(byName, symbol.name, I18n.t('The state "%s" does not exist', id), "warning");
            }
        }
        return byName;
    }, [checkedSymbolProblems, chart.symbols, missingStates]);

    /**
     * Makes a state the initial state of its level: of its parent, or of the chart for top level states
     *
     * @param id ID of the state
     */
    const setInitial = (id: string): void => {
        const parentId = nodes.find(n => n.id === id)?.parentId;
        if (parentId) {
            updateState(parentId, { initial: id });
        } else {
            updateChart({ initial: id });
        }
    };

    const initialIds = useMemo(
        () => getInitialStateIds(nodes, chart.initial, chart.parallel),
        [nodes, chart.initial, chart.parallel],
    );
    const executionOrder = useMemo(() => getExecutionOrder(nodes, chart.parallel), [nodes, chart.parallel]);
    const exclusiveParents = useMemo(() => getExclusiveParentIds(nodes), [nodes]);
    const depths = useMemo(() => getNestingDepths(nodes), [nodes]);
    /** disabled states, also the sub states of disabled states: they are not executed and shown light gray */
    const disabledIds = useMemo(() => getDisabledNodeIds(nodes), [nodes]);
    /** Color of disabled transitions, light gray in both themes */
    const disabledColor = theme.palette.grey[theme.palette.mode === "dark" ? 700 : 400];

    /** the chart is paused: the active states and values shown are the last ones before, frozen */
    const liveFrozen = savedChart.enabled === false && !simulating;
    const displayNodes = useMemo(
        () =>
            nodes.map(n => ({
                ...n,
                // the extra fields are only read by the node components
                data: {
                    ...n.data,
                    isInitial: initialIds.has(n.id),
                    isActive: activeIds.includes(n.id),
                    // a paused chart shows its last active states as frozen
                    frozen: liveFrozen,
                    isDropTarget: n.id === dropTarget,
                    problems: problems.get(n.id),
                    order: executionOrder.get(n.id),
                    // like the runtime, the history junction is only used with exclusive sub states
                    history: n.type === "state" && !!n.data.state.history && exclusiveParents.has(n.id),
                    breakpoint: breakpoints.has(n.id),
                    depth: depths.get(n.id),
                    disabled: disabledIds.has(n.id),
                } as any,
            })),
        [
            nodes,
            initialIds,
            executionOrder,
            exclusiveParents,
            depths,
            disabledIds,
            activeIds,
            liveFrozen,
            dropTarget,
            problems,
            breakpoints,
        ],
    );
    const displayEdges = useMemo(() => {
        const outgoing: Record<string, number> = {};
        edges.forEach(e => (outgoing[e.source] = (outgoing[e.source] || 0) + 1));
        const offsets = getParallelOffsets(edges);
        // the ends of a transition fixed by the user are not moved sideways, so its label stays on its arrow
        const labelStack = getLabelStackOffsets(
            edges
                .filter(e => !isValidAnchor(e.data?.transition.sourceAnchor))
                .filter(e => !isValidAnchor(e.data?.transition.targetAnchor))
                .map(e => ({
                    id: e.id,
                    source: e.source,
                    target: e.target,
                    lines: (e.data?.transition.label || "").split("\n").length,
                })),
        );
        return edges.map(e => {
            const toChild = isDescendantNode(nodes, e.source, e.target);
            const toParent = !toChild && isDescendantNode(nodes, e.target, e.source);
            // not executed: disabled itself, or a transition from or to a disabled state
            const disabled = !!e.data?.transition.disabled || disabledIds.has(e.source) || disabledIds.has(e.target);
            return {
                ...e,
                // like the nodes: no zooming on double click and no panning when dragging the edge
                className: "nopan",
                // the arrowhead in the light gray of a disabled transition
                markerEnd: disabled ? { ...markerEnd, color: disabledColor } : markerEnd,
                data: {
                    ...e.data,
                    showPriority: outgoing[e.source] > 1,
                    // a transition to an own child which keeps the parent active
                    inner: toChild && !e.data?.transition.reenterParent,
                    nesting: toChild ? "toChild" : toParent ? "toParent" : undefined,
                    offset: offsets.get(e.id),
                    labelStack: labelStack.get(e.id),
                    orthogonal: !!chart.orthogonalTransitions,
                    disabled,
                    disabledColor,
                    problems: problems.get(e.id),
                    flash: flashing.has(e.id),
                    breakpoint: breakpoints.has(e.id),
                    onAnchorChange: changeAnchor,
                    onReconnect: reconnectTransition,
                    onReconnectPreview: setDropTarget,
                    onLabelMove: moveLabel,
                    onSelect: selectByLabel,
                },
            } as TransitionFlowEdge;
        });
    }, [
        edges,
        nodes,
        disabledIds,
        disabledColor,
        chart.orthogonalTransitions,
        problems,
        flashing,
        breakpoints,
        changeAnchor,
        reconnectTransition,
        moveLabel,
        selectByLabel,
    ]);

    /**
     * Selects a transition, e.g. from the history
     *
     * @param id ID of the transition
     */
    const selectTransition = (id: string): void => {
        setNodes(nds => nds.map(n => (n.selected ? { ...n, selected: false } : n)));
        setEdges(eds => eds.map(e => ({ ...e, selected: e.id === id })));
    };

    /** where the variables are used, for the list in the details of a variable */
    const symbolUsages = useMemo(
        () => findSymbolUsages(flowToChart(chart, nodes, edges)),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [codeSignature],
    );

    /**
     * @param kind Kind of the element
     * @param id Its ID
     * @returns its name in the list of uses of a variable: the name of a state, "Off → On" for a transition, the
     *   functions declared in a function block
     */
    const describeElement = (kind: SymbolUsage["kind"], id: string): string => {
        const stateName = (stateId: string): string => {
            const node = nodes.find(n => n.id === stateId);
            return node?.type === "state" ? node.data.state.name : stateId;
        };
        if (kind === "transition") {
            const edge = edges.find(e => e.id === id);
            return edge ? `${stateName(edge.source)} → ${stateName(edge.target)}` : id;
        }
        if (kind === "function") {
            const node = nodes.find(n => n.id === id);
            const declared = node?.type === "function" ? getDeclarations(node.data.fn.code).map(d => d.name) : [];
            return declared.length ? declared.join(", ") : I18n.t("Function");
        }
        return stateName(id);
    };

    /**
     * Selects an element and moves the view to it, keeping the zoom. The panel stays at the variables.
     *
     * @param kind Kind of the element
     * @param id Its ID
     */
    const showElement = (kind: SymbolUsage["kind"], id: string): void => {
        let center: { x: number; y: number } | null = null;
        const middle = (rect: Rect | null): { x: number; y: number } | null =>
            rect && { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        if (kind === "transition") {
            const edge = edges.find(e => e.id === id);
            const from = edge && middle(getRect(edge.source));
            const to = edge && middle(getRect(edge.target));
            center = from && to ? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 } : null;
            selectTransition(id);
        } else {
            center = middle(getRect(id));
            setNodes(nds => nds.map(n => (n.selected === (n.id === id) ? n : { ...n, selected: n.id === id })));
            setEdges(eds => eds.map(e => (e.selected ? { ...e, selected: false } : e)));
        }
        if (center) {
            void reactFlow.setCenter(center.x, center.y, { zoom: reactFlow.getZoom(), duration: 300 });
        }
    };

    /** Color of the transitions and their arrowheads */
    const edgeColor = theme.palette.mode === "dark" ? theme.palette.common.white : theme.palette.common.black;

    return (
        <Box sx={{ display: "flex", height: "100%", minHeight: 0 }}>
            <GlobalStyles
                styles={{
                    // a taken transition: thick and colored, then back to normal
                    "@keyframes statechart-flash": {
                        from: { strokeWidth: 6, stroke: theme.palette.success.main },
                        to: { strokeWidth: 1, stroke: theme.palette.success.main },
                    },
                    // the points to drag a new transition from only appear when needed: over the state, while it is
                    // selected (touch screens have no hover) and on all states while a transition is dragged
                    // larger than the defaults of React Flow (6 and 5 px), easier to hit, also on touch screens
                    ".statechart-flow .react-flow__handle": {
                        width: 10,
                        height: 10,
                        opacity: 0,
                        transition: "opacity 0.15s",
                    },
                    ".statechart-flow .react-flow__resize-control.handle": { width: 10, height: 10, borderRadius: 2 },
                    [[
                        ".statechart-flow .react-flow__node:hover .react-flow__handle",
                        ".statechart-flow .react-flow__node.selected .react-flow__handle",
                        ".statechart-flow.statechart-connecting .react-flow__handle",
                    ].join(", ")]: { opacity: 1 },
                }}
            />
            <Box sx={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
                <Toolbar
                    variant="dense"
                    // wraps in a narrow window instead of cutting off the buttons
                    sx={{ gap: 0.5, flexWrap: "wrap", borderBottom: 1, borderColor: "divider" }}
                >
                    {/* editing on the left, ordered by how often it is needed */}
                    <ToolButton
                        title={`${I18n.t("Save")} (Ctrl+S, ${changed ? I18n.t("unsaved changes") : I18n.t("no changes")})`}
                        icon={<SaveIcon />}
                        // highlighted when there is something to save
                        color={changed ? "primary" : "default"}
                        disabled={!changed || saving}
                        onClick={save}
                    />
                    <ToolDivider />
                    <ToolButton
                        title={`${I18n.t("Undo")} (Ctrl+Z)`}
                        icon={<UndoIcon />}
                        disabled={!history.canUndo}
                        onClick={history.undo}
                    />
                    <ToolButton
                        title={`${I18n.t("Redo")} (Ctrl+Y)`}
                        icon={<RedoIcon />}
                        disabled={!history.canRedo}
                        onClick={history.redo}
                    />
                    <ToolDivider />
                    <ToolButton
                        title={`${I18n.t("Cut")} (Ctrl+X)`}
                        icon={<CutIcon />}
                        disabled={!nodes.some(n => n.selected)}
                        onClick={cut}
                    />
                    <ToolButton
                        title={`${I18n.t("Copy")} (Ctrl+C)`}
                        icon={<CopyIcon />}
                        disabled={!nodes.some(n => n.selected)}
                        onClick={copy}
                    />
                    <ToolButton
                        title={`${I18n.t("Paste")} (Ctrl+V)`}
                        icon={<PasteIcon />}
                        disabled={!hasClipboard}
                        onClick={paste}
                    />
                    <ToolButton
                        title={`${I18n.t("Delete")} (${I18n.t("Del")})`}
                        icon={<DeleteIcon />}
                        // states, function blocks, notes and transitions can be deleted
                        disabled={!nodes.some(n => n.selected) && !edges.some(e => e.selected)}
                        // red only on hover, like the delete buttons of the list of charts
                        hoverColor="error"
                        onClick={deleteSelection}
                    />
                    <ToolDivider />
                    <ToolButton
                        title={I18n.t("Add state")}
                        icon={<AddStateIcon />}
                        // in the colors of the elements they add, like the headings of their properties
                        color={ELEMENT_STYLES.state.color}
                        onClick={addState}
                    />
                    <ToolButton
                        title={I18n.t("Add function")}
                        icon={<FunctionIcon />}
                        color={ELEMENT_STYLES.function.color}
                        onClick={addFunction}
                    />
                    <ToolButton
                        title={I18n.t("Add note")}
                        icon={<NoteIcon />}
                        color={ELEMENT_STYLES.note.color}
                        onClick={addNote}
                    />
                    <ToolDivider />
                    {/* the anchor of the menu */}
                    <span ref={alignButton}>
                        <ToolButton
                            title={I18n.t("Align the selected elements")}
                            icon={<AlignLeftIcon />}
                            disabled={selectedNodes.length < 2}
                            onClick={() => setAlignMenu(alignButton.current)}
                        />
                    </span>
                    <Menu
                        anchorEl={alignMenu}
                        open={!!alignMenu}
                        onClose={() => setAlignMenu(null)}
                    >
                        {ALIGNMENTS.map(({ alignment, title, icon }) => (
                            <MenuItem
                                key={alignment}
                                dense
                                // distributing needs one in the middle
                                disabled={alignment.startsWith("distribute") && selectedNodes.length < 3}
                                onClick={() => align(alignment)}
                            >
                                <ListItemIcon>{icon}</ListItemIcon>
                                <ListItemText>{I18n.t(title)}</ListItemText>
                            </MenuItem>
                        ))}
                        <Divider />
                        {SIZE_MATCHES.map(({ match, title, icon }) => (
                            <MenuItem
                                key={match}
                                dense
                                onClick={() => matchSize(match)}
                            >
                                <ListItemIcon>{icon}</ListItemIcon>
                                <ListItemText>{I18n.t(title)}</ListItemText>
                            </MenuItem>
                        ))}
                    </Menu>
                    <ToolButton
                        title={I18n.t(snapToGrid ? "snapToGridOn" : "snapToGridOff")}
                        icon={snapToGrid ? <GridOnIcon /> : <GridOffIcon />}
                        // highlighted while it is switched on
                        color={snapToGrid ? "primary" : "default"}
                        onClick={toggleSnapToGrid}
                    />
                    {/* the anchor of the menu */}
                    <span ref={viewButton}>
                        <ToolButton
                            title={I18n.t("View")}
                            icon={<ViewIcon />}
                            onClick={() => setViewMenu(viewButton.current)}
                        />
                    </span>
                    <Menu
                        anchorEl={viewMenu}
                        open={!!viewMenu}
                        onClose={() => setViewMenu(null)}
                    >
                        {/* the menu stays open, so several options can be switched at once */}
                        {VIEW_OPTIONS.map(({ option, title }) => (
                            <MenuItem
                                key={option}
                                dense
                                onClick={() => toggleView(option)}
                            >
                                <ListItemIcon>{view[option] && <CheckIcon fontSize="small" />}</ListItemIcon>
                                <ListItemText>{I18n.t(title)}</ListItemText>
                            </MenuItem>
                        ))}
                    </Menu>
                    <ToolButton
                        title={I18n.t("Fit view")}
                        icon={<FitViewIcon />}
                        disabled={!nodes.length}
                        onClick={() => void reactFlow.fitView({ ...FIT_VIEW_OPTIONS, duration: 300 })}
                    />
                    {/* output and running the chart on the right */}
                    <Box sx={{ flex: 1 }} />
                    <ToolButton
                        title={I18n.t("Show code")}
                        icon={<CodeIcon />}
                        onClick={() => setGeneratedCode(generateChartCode(flowToChart(chart, nodes, edges), chartId))}
                    />
                    <ToolButton
                        title={`${I18n.t("Export chart")}${changed ? ` (${I18n.t("including unsaved changes")})` : ""}`}
                        icon={<ExportIcon />}
                        onClick={exportChart}
                    />
                    <ToolButton
                        title={I18n.t("Export as image (PNG)")}
                        icon={<ImageIcon />}
                        disabled={exportingImage || !nodes.length}
                        onClick={() => void exportImage()}
                    />
                    <ToolDivider />
                    {/* the saved state of the chart, unsaved changes do not matter */}
                    <ToolButton
                        title={I18n.t(savedChart.enabled === false ? "Start chart" : "Pause chart")}
                        icon={savedChart.enabled === false ? <StartIcon /> : <PauseIcon />}
                        // the same colors as in the list of charts
                        color={savedChart.enabled === false ? "success" : "warning"}
                        onClick={onTogglePaused}
                    />
                    <ToolButton
                        title={I18n.t(showLive ? "Hide live values" : "Show live values")}
                        icon={<LiveIcon />}
                        // green like a running chart in the list of charts
                        color={showLive ? "success" : "default"}
                        // the live values are needed to set the inputs of a simulation
                        disabled={simulating}
                        onClick={() => {
                            saveSetting(SHOW_LIVE_KEY, !showLive);
                            setShowLive(!showLive);
                        }}
                    />
                    <ToolButton
                        title={I18n.t(simulating ? "Stop simulation" : "simulationStartTitle")}
                        icon={<SimulationIcon />}
                        color={simulating ? "warning" : "default"}
                        // the simulation runs the chart as shown, including unsaved changes
                        onClick={() =>
                            simulating
                                ? onSimulate("simulationStop")
                                : onSimulate("simulationStart", {
                                      chart: getCurrentChart(),
                                      breakpoints: [...breakpoints],
                                  })
                        }
                    />
                </Toolbar>
                <Box
                    ref={flowBox}
                    className={connecting ? "statechart-flow statechart-connecting" : "statechart-flow"}
                    sx={{ flex: 1, minHeight: 0 }}
                >
                    <ReactFlow
                        nodes={displayNodes}
                        edges={displayEdges}
                        nodeTypes={nodeTypes}
                        edgeTypes={edgeTypes}
                        onNodesChange={onNodesChange}
                        onEdgesChange={onEdgesChange}
                        onConnect={onConnect}
                        onNodeDoubleClick={showProperties}
                        onEdgeDoubleClick={showProperties}
                        onNodeDrag={onNodeDrag}
                        onNodeDragStop={onNodeDragStop}
                        // children above their parents, transitions of children above the parents as well
                        zIndexMode="auto"
                        // the grips to move the ends of the selected transition are on the borders of the states
                        elevateEdgesOnSelect
                        connectionMode={ConnectionMode.Loose}
                        colorMode={theme.palette.mode}
                        // black transitions instead of the gray of React Flow (white in the dark theme), the
                        // selected one in the primary color
                        style={
                            {
                                "--xy-edge-stroke": edgeColor,
                                "--xy-edge-stroke-selected": theme.palette.primary.main,
                            } as React.CSSProperties
                        }
                        defaultMarkerColor={edgeColor}
                        // the states snap to the dots of the background
                        snapToGrid={snapToGrid}
                        snapGrid={[GRID_SIZE, GRID_SIZE]}
                        deleteKeyCode={["Delete", "Backspace"]}
                        fitView
                        fitViewOptions={FIT_VIEW_OPTIONS}
                    >
                        {showGrid && (
                            <Background
                                gap={GRID_SIZE}
                                // React Flow draws the dots half a gap away from the multiples of the gap, where the
                                // states snap to: this moves the centers of the dots (radius 0.5) onto the multiples
                                offset={0.5 - GRID_SIZE / 2}
                            />
                        )}
                        {view.zoom && <Controls fitViewOptions={FIT_VIEW_OPTIONS} />}
                        {view.minimap && (
                            <MiniMap
                                pannable
                                zoomable
                            />
                        )}
                        {(showLive || simulating) && (
                            <Panel position="top-left">
                                <LiveValuesPanel
                                    symbols={chart.symbols}
                                    values={liveValues}
                                    frozenAt={liveFrozen ? liveValuesTs : null}
                                    simulating={simulating}
                                    onSetInput={(name, value) => onSimulate("simulationInput", { name, value })}
                                    onEvent={name => onSimulate("simulationEvent", { name })}
                                />
                            </Panel>
                        )}
                        {simulating && (
                            <Panel position="top-center">
                                <SimulationBar
                                    status={simulationStatus}
                                    onCommand={onSimulate}
                                />
                            </Panel>
                        )}
                    </ReactFlow>
                </Box>
            </Box>
            <ResizablePanel
                side="right"
                storageKey="statechart.propertiesWidth"
                defaultWidth={360}
                // the tabs and the buttons of the variables must stay visible
                minWidth={320}
                maxWidth={900}
                label={I18n.t("Properties")}
                expandRequest={propertiesRequest}
            >
                <Tabs
                    value={panelTab}
                    onChange={(_e, value: string) => setPanelTab(value)}
                    variant="fullWidth"
                    // icons in front of the labels, compact enough for a narrow panel
                    sx={{ "& .MuiTab-root": { minHeight: 48, minWidth: 0, px: 1, gap: 0.5 } }}
                >
                    <Tab
                        value="properties"
                        icon={<PropertiesIcon fontSize="small" />}
                        iconPosition="start"
                        label={I18n.t("Properties")}
                    />
                    <Tab
                        value="symbols"
                        icon={<VariablesIcon fontSize="small" />}
                        iconPosition="start"
                        label={I18n.t("Variables")}
                    />
                    <Tab
                        value="history"
                        icon={<HistoryIcon fontSize="small" />}
                        iconPosition="start"
                        label={I18n.t("History")}
                    />
                </Tabs>
                <Box sx={{ p: 2, overflow: "auto", flex: 1 }}>
                    {panelTab === "properties" ? (
                        <PropertiesPanel
                            chart={chart}
                            selectedState={selectedState}
                            selectedTransition={selectedTransition}
                            selectedFunction={selectedFunction}
                            selectedNote={selectedNote}
                            onNoteChange={updateNote}
                            isInitial={!!selectedState && initialIds.has(selectedState.id)}
                            executionOrder={selectedState ? executionOrder.get(selectedState.id) : undefined}
                            canHaveHistory={!!selectedState && exclusiveParents.has(selectedState.id)}
                            breakpoints={breakpoints}
                            onToggleBreakpoint={toggleBreakpoint}
                            toChild={
                                !!selectedTransition &&
                                isDescendantNode(nodes, selectedTransition.source, selectedTransition.target)
                            }
                            onSetInitial={setInitial}
                            functions={functions}
                            declarations={declarations}
                            onChartChange={updateChart}
                            backups={backups}
                            onRestoreBackup={restoreBackup}
                            onStateChange={updateState}
                            onTransitionChange={updateTransition}
                            onFunctionChange={updateFunction}
                            onDeleteNode={id => void reactFlow.deleteElements({ nodes: [{ id }] })}
                            onDeleteTransition={id => void reactFlow.deleteElements({ edges: [{ id }] })}
                        />
                    ) : panelTab === "symbols" ? (
                        <SymbolsEditor
                            symbols={chart.symbols}
                            problems={symbolProblems}
                            onChange={symbols => updateChart({ symbols })}
                            liveValues={liveValues}
                            usages={symbolUsages}
                            describeElement={describeElement}
                            onShowElement={showElement}
                            socket={socket}
                            theme={theme}
                        />
                    ) : (
                        <HistoryPanel
                            history={chartHistory}
                            transitionIds={new Set(edges.map(e => e.id))}
                            onSelectTransition={selectTransition}
                            onClear={onClearHistory}
                        />
                    )}
                </Box>
            </ResizablePanel>
            {generatedCode !== null && (
                <GeneratedCodeDialog
                    code={generatedCode}
                    unsaved={changed}
                    onClose={() => setGeneratedCode(null)}
                />
            )}
        </Box>
    );
}

/**
 * Graphical editor for one chart
 *
 * @param props Component properties
 */
export default function ChartEditor(props: ChartEditorProps): React.JSX.Element {
    return (
        <ReactFlowProvider>
            <ChartEditorInner {...props} />
        </ReactFlowProvider>
    );
}
