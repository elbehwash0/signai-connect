/**
 * Icon vocabulary.
 *
 * The app previously drew icons with Material Symbols ligatures — `<span
 * className="material-symbols-outlined">delete</span>` — which renders the
 * literal word "delete" until a webfont arrives, and cannot be sized or
 * coloured like the rest of the UI. These are the lucide equivalents.
 *
 * Names here describe the *role* rather than the picture, so a call site reads
 * `<Delete />` and the drawing can be swapped without touching 21 files.
 * Everything is a re-export, so unused icons are still tree-shaken away.
 *
 * lucide 1.x removed the old deprecated aliases, hence `CircleAlert` rather
 * than `AlertCircle` and `ClockFading` rather than `History`.
 */
export {
    /* actions */
    Trash2 as Delete,
    Trash2 as DeleteSweep,
    Pencil as Edit,
    Save,
    Plus as Add,
    Check,
    X as Close,
    Send,
    Search,
    Settings,
    Wrench as Build,
    RefreshCw as Sync,
    RotateCcw as Replay,
    Delete as Backspace,
    ExternalLink as OpenInNew,
    LogOut as Logout,
    EllipsisVertical as MoreVert,
    Menu,
    SlidersHorizontal as Tune,

    /* navigation */
    ArrowLeft as ArrowBack,
    ArrowRight as ArrowForward,
    ChevronLeft,
    ChevronRight,
    House as Home,
    LayoutDashboard as Dashboard,
    LayoutGrid as Category,

    /* media / playback */
    Play as PlayArrow,
    CirclePlay as PlayCircle,
    Pause,
    CircleStop as StopCircle,
    Video as Videocam,
    VideoOff as VideocamOff,
    Video as VideoCameraFront,
    Mic,
    Clapperboard as MovieFilter,
    ListVideo as FeaturedPlayList,
    Circle as FiberManualRecord,
    Circle as RadioButtonUnchecked,
    LoaderCircle as ProgressActivity,
    Volume2 as VolumeUp,

    /* domain: signing, translation, learning */
    Languages as Translate,
    Hand as Gesture,
    Hand as BackHand,
    Hand as WavingHand,
    /* A hand held in a specific configuration rather than an open palm. The
       dictionary is a list of handshapes, so its icon is a handshape — the
       previous A-Z book said the entries were spelled rather than signed. */
    HandMetal as Handshape,
    Speech as RecordVoiceOver,
    GraduationCap as School,
    BookOpen as MenuBook,
    Brain as Psychology,
    Bot as SmartToy,
    Cpu as Memory,
    Cpu as ModelTraining,

    /* people / social */
    User as Person,
    UserPlus as PersonAdd,
    UserCog as ManageAccounts,
    Users as Group,
    Users as Groups,
    MessageCircle as ChatBubble,
    MessageCircle as ChatBubbleOutline,
    MessageSquare as Chat,
    MessagesSquare as Forum,
    ThumbsUp as ThumbUp,
    Handshake,
    Rss as RssFeed,
    SquarePen as PostAdd,

    /* status / feedback */
    CircleAlert as Error,
    TriangleAlert as Warning,
    CircleCheck as CheckCircle,
    Info,
    CloudOff,
    Bell as Notifications,
    Zap as Bolt,
    Flame as LocalFireDepartment,
    TrendingUp,
    ChartLine as Analytics,
    ClockFading as HistoryIcon,
    Clock as Schedule,

    /* misc */
    Mail,
    Lock,
    ShieldCheck as Security,
    Globe as Public,
    MapPin as LocationOn,
    Cookie,
    ListChecks as Rule,
    Headset as ContactSupport,
    CircleQuestionMark as HelpOutline,
    Sun,
    Moon,
} from 'lucide-react';

export type { LucideIcon, LucideProps } from 'lucide-react';
