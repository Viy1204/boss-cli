'use client'

import CopyCommandButton from '@/components/CopyCommandButton'
import { INSTALL_COMMAND, NPM_PACKAGE_URL, REPO_URL } from '@/lib/site'

export default function CTA() {
  return (
    <section className="py-24 px-6 border-t border-slate-800">
      <div className="max-w-6xl mx-auto">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-8 sm:p-12">
          <h2 className="text-3xl font-bold text-white mb-4">立即开始使用</h2>
          <p className="text-slate-400 mb-8 max-w-lg">
            一行命令安装，开箱即用。无论是个人 HR 还是招聘团队，boss-cli 都能大幅提升你的招聘效率。完全开源免费。
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <CopyCommandButton command={INSTALL_COMMAND} variant="primary" />
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 text-sm font-medium rounded-md transition-colors"
            >
              在 GitHub 查看源码
            </a>
            <a
              href={NPM_PACKAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 text-sm font-medium rounded-md transition-colors"
            >
              在 NPM 查看
            </a>
          </div>
        </div>
      </div>
    </section>
  )
}
