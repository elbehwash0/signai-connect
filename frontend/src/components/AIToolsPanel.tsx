import { useState } from 'react';

export default function AIToolsPanel() {
    const [cacheWord, setCacheWord] = useState('');
    const [sfixWord, setSfixWord] = useState('');
    const [animatorAction, setAnimatorAction] = useState('status');
    const [animatorWord, setAnimatorWord] = useState('');
    const [msg, setMsg] = useState<{type: 'error'|'success', text: string} | null>(null);

    const callApi = async (endpoint: string, body?: any) => {
        setMsg(null);
        try {
            const res = await fetch(`http://localhost:3001/api/${endpoint}`, {
                method: 'POST',
                headers: body ? { 'Content-Type': 'application/json' } : undefined,
                body: body ? JSON.stringify(body) : undefined
            });
            const data = await res.json();
            if (res.ok) {
                setMsg({ type: 'success', text: data.message || 'Success!' });
            } else {
                setMsg({ type: 'error', text: data.message || 'An error occurred.' });
            }
        } catch (e: any) {
            setMsg({ type: 'error', text: 'Could not connect to API Bridge (port 3001).' });
        }
    };

    return (
        <div className="flex flex-col gap-6 w-full max-w-[1200px] mx-auto p-4 md:p-8">
            <div className="flex flex-col gap-2">
                <h2 className="text-white text-3xl font-bold tracking-tight">AI Training & Dataset Management</h2>
                <p className="text-[#94a3b8] text-base">Manage the sign language AI datasets, cache, and ML avatar functionalities.</p>
            </div>

            {msg && (
                <div className={`px-4 py-3 rounded-xl text-sm font-medium border ${msg.type === 'error' ? 'bg-red-500/10 border-red-500/30 text-red-400' : 'bg-green-500/10 border-green-500/30 text-green-400'}`}>
                    {msg.text.split('\n').map((line, i) => <div key={i}>{line}</div>)}
                </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                
                {/* 1. Collect Custom Data */}
                <div className="flex flex-col gap-4 rounded-xl p-6 bg-[#1a2233] border border-[#2d3748] shadow-sm">
                    <div className="flex items-center gap-3 mb-2">
                        <span className="material-symbols-outlined text-[#2b6cee] text-2xl">videocam</span>
                        <h3 className="text-white text-lg font-bold">Collect Custom Data</h3>
                    </div>
                    <p className="text-[#94a3b8] text-sm flex-1">
                        Launch the data collector camera to record and process new dataset entries for sign language recognition.
                    </p>
                    <button 
                        onClick={() => callApi('collect-data')}
                        className="w-full bg-[#6C5CE7] hover:bg-blue-600 text-white font-medium py-2 px-4 rounded-lg flex items-center justify-center gap-2 mt-2 transition-colors"
                    >
                        <span className="material-symbols-outlined text-sm">open_in_new</span> Launch Collector
                    </button>
                </div>

                {/* 2. Clear Word Cache */}
                <div className="flex flex-col gap-4 rounded-xl p-6 bg-[#1a2233] border border-[#2d3748] shadow-sm">
                    <div className="flex items-center gap-3 mb-2">
                        <span className="material-symbols-outlined text-red-400 text-2xl">delete_sweep</span>
                        <h3 className="text-white text-lg font-bold">Clear Word Cache</h3>
                    </div>
                    <p className="text-[#94a3b8] text-sm mb-2">
                        Delete cached ML landmarks and rendered frames for a specific word (clears both Arabic and English variants).
                    </p>
                    <input 
                        type="text" 
                        placeholder="Enter word (e.g., hello or مرحبا)" 
                        value={cacheWord}
                        onChange={(e) => setCacheWord(e.target.value)}
                        className="w-full bg-[#06060b] text-white border border-[#2d3748] rounded-lg px-4 py-2 focus:outline-none focus:border-[#6C5CE7]"
                    />
                    <button 
                        onClick={() => callApi('clear-cache', { word: cacheWord })}
                        disabled={!cacheWord.trim()}
                        className="w-full bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 font-medium py-2 px-4 rounded-lg flex items-center justify-center gap-2 mt-auto transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        <span className="material-symbols-outlined text-sm">delete</span> Clear Cache
                    </button>
                </div>

                {/* 3. Animator V2 Utilities */}
                <div className="flex flex-col gap-4 rounded-xl p-6 bg-[#1a2233] border border-[#2d3748] shadow-sm">
                    <div className="flex items-center gap-3 mb-2">
                        <span className="material-symbols-outlined text-[#01d85c] text-2xl">build</span>
                        <h3 className="text-white text-lg font-bold">Animator V2 Utilities</h3>
                    </div>
                    <p className="text-[#94a3b8] text-sm mb-2">
                        Run advanced ML utilities on the sign animator pipeline.
                    </p>
                    
                    <select 
                        value={animatorAction} 
                        onChange={(e) => setAnimatorAction(e.target.value)}
                        className="w-full bg-[#06060b] text-white border border-[#2d3748] rounded-lg px-4 py-2 focus:outline-none focus:border-[#6C5CE7]"
                    >
                        <option value="status">Status Check (--status)</option>
                        <option value="words">Animate Words (--words)</option>
                        <option value="fix">Fix Word Clip (--fix)</option>
                        <option value="unfix">Unfix Word Clip (--unfix)</option>
                        <option value="sfix">Apply Special Fix (--sfix)</option>
                        <option value="unsfix">Remove Special Fix (--unsfix)</option>
                        <option value="list-fixed">List Fixed Clips (--list-fixed)</option>
                    </select>

                    <input 
                        type="text" 
                        placeholder={animatorAction === 'list-fixed' ? "Not required" : "Enter word(s) separated by space"} 
                        value={animatorWord}
                        onChange={(e) => setAnimatorWord(e.target.value)}
                        disabled={animatorAction === 'list-fixed'}
                        className="w-full bg-[#06060b] text-white border border-[#2d3748] rounded-lg px-4 py-2 focus:outline-none focus:border-[#6C5CE7] disabled:opacity-50 disabled:cursor-not-allowed"
                    />

                    <button 
                        onClick={() => callApi('animator-utility', { action: animatorAction, word: animatorWord })}
                        className="w-full bg-[#01d85c]/10 hover:bg-[#01d85c]/20 text-[#01d85c] border border-[#01d85c]/20 font-medium py-2 px-4 rounded-lg flex items-center justify-center gap-2 mt-auto transition-colors"
                    >
                        <span className="material-symbols-outlined text-sm">play_arrow</span> Run Utility
                    </button>
                </div>

                {/* 4. Record Special Fix (SFIX) */}
                <div className="flex flex-col gap-4 rounded-xl p-6 bg-[#1a2233] border border-[#2d3748] shadow-sm">
                    <div className="flex items-center gap-3 mb-2">
                        <span className="material-symbols-outlined text-purple-400 text-2xl">movie_filter</span>
                        <h3 className="text-white text-lg font-bold">Record Special Fix (SFIX)</h3>
                    </div>
                    <p className="text-[#94a3b8] text-sm mb-2">
                        Launch the SFIX recorder to capture an independent, high-priority avatar animation for a specific word.
                    </p>
                    <input 
                        type="text" 
                        placeholder="Enter word to record" 
                        value={sfixWord}
                        onChange={(e) => setSfixWord(e.target.value)}
                        className="w-full bg-[#06060b] text-white border border-[#2d3748] rounded-lg px-4 py-2 focus:outline-none focus:border-[#6C5CE7]"
                    />
                    <button 
                        onClick={() => callApi('sfix-record', { word: sfixWord })}
                        disabled={!sfixWord.trim()}
                        className="w-full bg-purple-500/10 hover:bg-purple-500/20 text-purple-400 border border-purple-500/20 font-medium py-2 px-4 rounded-lg flex items-center justify-center gap-2 mt-auto transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        <span className="material-symbols-outlined text-sm">fiber_manual_record</span> Launch SFIX Recorder
                    </button>
                </div>

            </div>
        </div>
    );
}
