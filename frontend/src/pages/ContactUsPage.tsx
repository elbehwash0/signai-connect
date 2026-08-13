import { useNavigate } from 'react-router-dom';

export default function ContactUsPage() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: '#11131b', color: '#e1e2ed', fontFamily: 'Lexend, sans-serif' }}>
      {/* TopNavBar */}
      <header className="sticky top-0 z-50 w-full border-b border-white/[0.06] shadow-sm" style={{ backgroundColor: 'rgba(16,22,34,0.8)', backdropFilter: 'blur(12px)' }}>
        <nav className="flex justify-between items-center h-16 px-6 mx-auto w-full" style={{ maxWidth: '1280px' }}>
          <div className="flex items-center gap-4">
            <span
              className="text-xl font-black tracking-tighter text-slate-100 flex items-center gap-2 cursor-pointer"
              onClick={() => navigate('/')}
            >
              Arabic SignAI
            </span>
          </div>
          <div className="hidden md:flex items-center gap-8 text-sm font-medium tracking-wide">
            <button
              onClick={() => navigate('/team')}
              className="hover:bg-white/[0.04]/50 rounded-lg transition-all active:scale-95 flex items-center px-2 text-[#8888A0]"
              style={{ transition: 'color 0.2s, background 0.2s' }}
              onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')}
              onMouseLeave={e => (e.currentTarget.style.color = '')}
            >
              Team
            </button>
            <button
              className="flex items-center px-2 pb-1 border-b-2"
              style={{ color: '#2b6cee', borderColor: '#2b6cee' }}
            >
              Contact
            </button>
            <button
              onClick={() => navigate('/privacy-policy')}
              className="text-[#8888A0] hover:bg-white/[0.04]/50 rounded-lg transition-all active:scale-95 flex items-center px-2"
              onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')}
              onMouseLeave={e => (e.currentTarget.style.color = '')}
            >
              Privacy Policy
            </button>
            <button
              onClick={() => navigate('/#features')}
              className="text-[#8888A0] hover:bg-white/[0.04]/50 rounded-lg transition-all active:scale-95 flex items-center px-2"
              onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')}
              onMouseLeave={e => (e.currentTarget.style.color = '')}
            >
              Features
            </button>
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={() => navigate('/signup')}
              className="text-white px-4 py-2 rounded-lg text-sm font-medium tracking-wide transition-colors"
              style={{ backgroundColor: '#2b6cee', boxShadow: '0 0 15px rgba(43,108,238,0.3)' }}
              onMouseEnter={e => (e.currentTarget.style.backgroundColor = '#1d4ed8')}
              onMouseLeave={e => (e.currentTarget.style.backgroundColor = '#2b6cee')}
            >
              Get Started
            </button>
          </div>
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-grow relative flex flex-col items-center justify-center py-20 px-6 overflow-hidden">
        <div className="w-full z-10 max-w-xl mx-auto flex flex-col items-center">
          <h1 className="text-4xl font-black tracking-tight text-slate-100 mb-4 text-center" style={{ letterSpacing: '-0.02em' }}>
            Get in Touch
          </h1>
          <p className="text-lg text-[#8888A0] mb-12 text-center leading-relaxed">
            Have questions about our real-time translation tech? Send us a message and our global team will respond swiftly.
          </p>

          <div className="flex flex-col gap-8 w-full max-w-sm">
            {/* Email */}
            <div className="flex items-start gap-4 group">
              <div
                className="p-3 rounded-xl border transition-colors"
                style={{ backgroundColor: '#272a32', borderColor: '#424654' }}
              >
                <span className="material-symbols-outlined" style={{ color: '#2b6cee' }}>mail</span>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-100 mb-1">Email</h3>
                <a
                  href="mailto:ArabicSignAI@gmail.com"
                  className="text-base text-[#8888A0] transition-colors"
                  onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')}
                  onMouseLeave={e => (e.currentTarget.style.color = '')}
                >
                  ArabicSignAI@gmail.com
                </a>
              </div>
            </div>

            {/* Location */}
            <div className="flex items-start gap-4 group">
              <div
                className="p-3 rounded-xl border transition-colors"
                style={{ backgroundColor: '#272a32', borderColor: '#424654' }}
              >
                <span className="material-symbols-outlined" style={{ color: '#2b6cee' }}>location_on</span>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-100 mb-1">Global HQ</h3>
                <p className="text-base text-[#8888A0]">
                  Egypt, ARE<br />Assiut
                </p>
              </div>
            </div>

            {/* Hours */}
            <div className="flex items-start gap-4 group">
              <div
                className="p-3 rounded-xl border transition-colors"
                style={{ backgroundColor: '#272a32', borderColor: '#424654' }}
              >
                <span className="material-symbols-outlined" style={{ color: '#2b6cee' }}>schedule</span>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-100 mb-1">Operating Hours</h3>
                <p className="text-base text-[#8888A0]">Mon-Fri: 9:00 AM - 6:00 PM GST</p>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="w-full border-t border-white/[0.06] mt-20" style={{ backgroundColor: '#101622' }}>
        <div className="py-12 px-6 mx-auto flex flex-col md:flex-row justify-between items-center gap-6" style={{ maxWidth: '1280px' }}>
          <div className="text-lg font-bold text-slate-200 flex flex-col gap-2">
            Arabic SignAI
            <span className="text-xs text-[#8888A0] font-normal">© 2026 SignAI Velocity. High-performance linguistic mastery.</span>
          </div>
          <div className="flex flex-wrap items-center justify-center md:justify-end gap-x-6 gap-y-3 text-xs md:text-sm">
            <button onClick={() => navigate('/privacy-policy')} className="text-slate-500 transition-colors hover:-translate-y-0.5 duration-200" onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Privacy Policy</button>
            <button onClick={() => navigate('/terms-of-service')} className="text-slate-500 transition-colors hover:-translate-y-0.5 duration-200" onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Terms of Service</button>
            <button onClick={() => navigate('/cookie-policy')} className="text-slate-500 transition-colors hover:-translate-y-0.5 duration-200" onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Cookie Policy</button>
            <button onClick={() => navigate('/accessibility')} className="text-slate-500 transition-colors hover:-translate-y-0.5 duration-200" onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Accessibility</button>
            <button onClick={() => navigate('/contact')} className="text-white font-semibold transition-colors hover:-translate-y-0.5 duration-200" onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Contact Support</button>
          </div>
        </div>
      </footer>
    </div>
  );
}
