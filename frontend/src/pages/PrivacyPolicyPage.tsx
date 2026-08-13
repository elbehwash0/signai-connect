import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

const sections = [
  { id: 'introduction', label: 'Introduction' },
  { id: 'data-collection', label: 'Data Collection' },
  { id: 'camera-permissions', label: 'Camera Permissions' },
  { id: 'data-security', label: 'Data Security' },
  { id: 'user-rights', label: 'User Rights' },
];

export default function PrivacyPolicyPage() {
  const navigate = useNavigate();
  const [activeSection, setActiveSection] = useState('introduction');

  useEffect(() => {
    const observers: IntersectionObserver[] = [];
    sections.forEach(({ id }) => {
      const el = document.getElementById(id);
      if (!el) return;
      const obs = new IntersectionObserver(
        ([entry]) => { if (entry.isIntersecting) setActiveSection(id); },
        { rootMargin: '-30% 0px -60% 0px', threshold: 0 }
      );
      obs.observe(el);
      observers.push(obs);
    });
    return () => observers.forEach(o => o.disconnect());
  }, []);

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: '#11131b', color: '#e1e2ed', fontFamily: 'Lexend, sans-serif' }}>
      {/* TopNavBar */}
      <nav className="sticky top-0 z-50 w-full border-b border-white/[0.06] shadow-sm" style={{ backgroundColor: 'rgba(16,22,34,0.8)', backdropFilter: 'blur(12px)' }}>
        <div className="flex justify-between items-center h-16 px-6 mx-auto w-full" style={{ maxWidth: '1280px' }}>
          <div className="text-xl font-black tracking-tighter text-slate-100 flex items-center gap-2 cursor-pointer" onClick={() => navigate('/')}>
            Arabic SignAI
          </div>
          <div className="hidden md:flex gap-8 text-sm font-medium tracking-wide">
            <button onClick={() => navigate('/team')}
              className="text-[#8888A0] hover:bg-white/[0.04]/50 rounded-lg transition-all active:scale-95 flex items-center px-2"
              onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>
              Team
            </button>
            <button onClick={() => navigate('/contact')}
              className="text-[#8888A0] hover:bg-white/[0.04]/50 rounded-lg transition-all active:scale-95 flex items-center px-2"
              onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>
              Contact
            </button>
            <button className="flex items-center px-2 pb-1 border-b-2" style={{ color: '#2b6cee', borderColor: '#2b6cee' }}>
              Privacy Policy
            </button>
            <button onClick={() => navigate('/#features')}
              className="text-[#8888A0] hover:bg-white/[0.04]/50 rounded-lg transition-all active:scale-95 flex items-center px-2"
              onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>
              Features
            </button>
          </div>
          <div className="flex items-center gap-4">
            <button onClick={() => navigate('/signup')}
              className="text-white px-4 py-2 rounded-lg text-sm font-medium tracking-wide transition-colors active:scale-95"
              style={{ backgroundColor: '#2b6cee', boxShadow: '0 0 15px rgba(43,108,238,0.3)' }}
              onMouseEnter={e => (e.currentTarget.style.backgroundColor = '#3b82f6')}
              onMouseLeave={e => (e.currentTarget.style.backgroundColor = '#2b6cee')}>
              Get Started
            </button>
          </div>
        </div>
      </nav>

      {/* Main Content */}
      <main className="flex-1 w-full mx-auto px-6 py-16 flex flex-col lg:flex-row gap-12 relative" style={{ maxWidth: '1280px' }}>
        {/* Sticky Sidebar */}
        <aside className="w-full lg:w-[280px] shrink-0">
          <div className="sticky rounded-xl p-6 border border-slate-700 shadow-sm" style={{ top: '88px', backgroundColor: '#1d1f27' }}>
            <h3 className="text-xs font-bold text-slate-100 mb-4 uppercase tracking-wider">Table of Contents</h3>
            <nav className="flex flex-col gap-3">
              {sections.map(({ id, label }) => {
                const isActive = activeSection === id;
                return (
                  <button key={id} onClick={() => scrollTo(id)}
                    className="text-base flex items-center gap-2 transition-all text-left"
                    style={{ color: isActive ? '#b2c5ff' : '#c3c6d7', fontWeight: isActive ? '600' : '400' }}
                    onMouseEnter={e => { if (!isActive) e.currentTarget.style.color = '#b2c5ff'; }}
                    onMouseLeave={e => { if (!isActive) e.currentTarget.style.color = '#c3c6d7'; }}>
                    <span className="w-1.5 h-1.5 rounded-full shrink-0 transition-colors"
                      style={{ backgroundColor: isActive ? '#b2c5ff' : '#424654' }} />
                    {label}
                  </button>
                );
              })}
            </nav>
          </div>
        </aside>

        {/* Article */}
        <article className="flex-1 max-w-[800px]">
          <div className="space-y-12">
            <section id="introduction">
              <h2 className="text-2xl font-bold text-slate-100 mb-6">1. Introduction</h2>
              <p className="text-lg text-[#8888A0] mb-4 leading-relaxed">
                At SignAI Velocity, we are committed to revolutionizing linguistic mastery while rigorously safeguarding your privacy. This Privacy Policy details how we handle information gathered when you use our high-performance educational platform, specifically concerning real-time sign language processing.
              </p>
            </section>

            <section id="data-collection">
              <h2 className="text-2xl font-bold text-slate-100 mb-6">2. Data Collection</h2>
              <p className="text-base text-[#8888A0] mb-4 leading-relaxed">
                To provide accurate, real-time feedback on your linguistic progress, we collect specific categories of data:
              </p>
              <ul className="list-disc list-outside ml-6 space-y-2 text-base text-[#8888A0]">
                <li><strong className="text-slate-100">Account Information:</strong> Profile details necessary for tracking your educational journey.</li>
                <li><strong className="text-slate-100">Usage Metrics:</strong> Data regarding your interaction with the platform to optimize our algorithms.</li>
                <li><strong className="text-slate-100">Telemetry Data:</strong> Device performance statistics to ensure low-latency processing.</li>
              </ul>
            </section>

            <section id="camera-permissions">
              <h2 className="text-2xl font-bold text-slate-100 mb-6">3. Camera Permissions &amp; Processing</h2>
              <div className="rounded-lg p-6 mb-6 border" style={{ backgroundColor: '#272a32', borderColor: '#424654' }}>
                <div className="flex items-start gap-4">
                  <span className="material-symbols-outlined text-2xl mt-1" style={{ color: '#01d85c' }}>video_camera_front</span>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100 mb-2">On-Device Processing Guarantee</h3>
                    <p className="text-base text-[#8888A0] leading-relaxed">
                      SignAI Velocity relies on your device's camera to analyze sign language gestures. <strong>We prioritize on-device processing.</strong> Video feeds are processed locally in real-time to extract skeletal and gesture data. Raw video footage is never transmitted to our servers unless explicitly authorized for diagnostic purposes.
                    </p>
                  </div>
                </div>
              </div>
            </section>

            <section id="data-security">
              <h2 className="text-2xl font-bold text-slate-100 mb-6">4. Data Security</h2>
              <p className="text-base text-[#8888A0] mb-4 leading-relaxed">
                We employ industry-standard encryption protocols (AES-256) for all data in transit and at rest. Access to anonymized training data is strictly controlled and limited to authorized personnel focused on algorithmic improvement.
              </p>
            </section>

            <section id="user-rights">
              <h2 className="text-2xl font-bold text-slate-100 mb-6">5. Your Rights</h2>
              <p className="text-base text-[#8888A0] mb-4 leading-relaxed">
                You maintain full control over your cognitive and linguistic data. You may request a complete export of your progress metrics or mandate the deletion of your account and associated telemetry at any time through your Account Settings.
              </p>
            </section>
          </div>
        </article>
      </main>

      {/* Footer */}
      <footer className="w-full border-t border-white/[0.06] mt-20" style={{ backgroundColor: '#101622' }}>
        <div className="py-12 px-6 mx-auto flex flex-col md:flex-row justify-between items-center gap-6" style={{ maxWidth: '1280px' }}>
          <div className="flex flex-col gap-2 items-center md:items-start">
            <div className="text-lg font-bold text-slate-200">SignAI Velocity</div>
            <p className="text-xs text-[#8888A0]">© 2026 Arabic SignAI. High-performance linguistic mastery.</p>
          </div>
          <nav className="flex flex-wrap justify-center gap-6 text-xs md:text-sm">
            <span className="text-white font-semibold">Privacy Policy</span>
            <button onClick={() => navigate('/terms-of-service')} className="text-slate-500 transition-colors hover:-translate-y-0.5 duration-200"
              onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Terms of Service</button>
            <button onClick={() => navigate('/cookie-policy')} className="text-slate-500 transition-colors hover:-translate-y-0.5 duration-200"
              onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Cookie Policy</button>
            <button onClick={() => navigate('/accessibility')} className="text-slate-500 transition-colors hover:-translate-y-0.5 duration-200"
              onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Accessibility</button>
            <button onClick={() => navigate('/contact')} className="text-slate-500 transition-colors hover:-translate-y-0.5 duration-200"
              onMouseEnter={e => (e.currentTarget.style.color = '#2b6cee')} onMouseLeave={e => (e.currentTarget.style.color = '')}>Contact Support</button>
          </nav>
        </div>
      </footer>
    </div>
  );
}
