// 最小 ASAR 读取/解包器。只依赖 node:fs，不引入 @electron/asar。
// 格式：0..3 u32(4) / 4..7 u32(data 区前的 pickle 长度) / 12..15 u32(header JSON 长度) /
// header JSON 从 16 开始 / 文件数据基址 = 8 + u32(4)。
// 这是 host-relax 2.x 的兜底实现；不尝试处理 link/符号链接，跳过而不是猜。
import fs from 'node:fs'
import path from 'node:path'

const HEADER_BASE = 16

export function openAsar(file) {
  const fd = fs.openSync(file, 'r')
  const head = Buffer.alloc(HEADER_BASE)
  fs.readSync(fd, head, 0, HEADER_BASE, 0)
  const pickleSize = head.readUInt32LE(4)
  const headerSize = head.readUInt32LE(12)
  if (!headerSize || headerSize > 64 * 1024 * 1024) throw new Error(`asar header 长度异常：${headerSize}`)
  const raw = Buffer.alloc(headerSize)
  fs.readSync(fd, raw, 0, headerSize, HEADER_BASE)
  let header
  try { header = JSON.parse(raw.toString('utf8')) } catch (error) {
    fs.closeSync(fd)
    throw new Error(`asar header 解析失败：${error.message}`)
  }
  const dataBase = 8 + pickleSize
  return { fd, file, header, dataBase }
}

export function walkAsar(header) {
  const out = []
  const visit = (node, rel) => {
    if (!node || typeof node !== 'object') return
    if (node.files) {
      for (const [name, child] of Object.entries(node.files)) visit(child, rel ? `${rel}/${name}` : name)
      return
    }
    if (node.link) return
    if (node.size === undefined) return
    out.push({ path: rel, offset: Number(node.offset ?? 0), size: Number(node.size), unpacked: node.unpacked === true })
  }
  visit(header, '')
  return out
}

export function readAsarFile(asar, rel) {
  const entry = walkAsar(asar.header).find((item) => item.path === rel)
  if (!entry) throw new Error(`asar 内找不到：${rel}`)
  if (entry.unpacked) {
    const p = `${asar.file}.unpacked/${rel}`
    return fs.readFileSync(p)
  }
  const buf = Buffer.alloc(entry.size)
  fs.readSync(asar.fd, buf, 0, entry.size, asar.dataBase + entry.offset)
  return buf
}

export function extractAsar(asar, dest, onProgress = () => {}) {
  const files = walkAsar(asar.header)
  const root = path.resolve(dest)
  let done = 0
  for (const entry of files) {
    const target = path.resolve(root, entry.path)
    if (!target.startsWith(root + path.sep)) throw new Error(`拒绝写出 asar 根目录：${entry.path}`)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    if (entry.unpacked) {
      const source = `${asar.file}.unpacked/${entry.path}`
      fs.copyFileSync(source, target)
    } else {
      const buf = Buffer.allocUnsafe(entry.size)
      let read = 0
      while (read < entry.size) {
        const n = fs.readSync(asar.fd, buf, read, entry.size - read, asar.dataBase + entry.offset + read)
        if (n <= 0) throw new Error(`asar 读取提前结束：${entry.path}`)
        read += n
      }
      fs.writeFileSync(target, buf)
    }
    done += 1
    if (done % 500 === 0) onProgress(done, files.length)
  }
  onProgress(done, files.length)
  return files.length
}

export function closeAsar(asar) {
  try { fs.closeSync(asar.fd) } catch { /* ignore */ }
}
