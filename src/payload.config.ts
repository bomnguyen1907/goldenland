import { postgresAdapter } from '@payloadcms/db-postgres'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { s3Storage } from '@payloadcms/storage-s3'
import path from 'path'
import { buildConfig } from 'payload'
import { fileURLToPath } from 'url'
import sharp from 'sharp'

import { Users } from './collections/Users'
import { Profiles } from './collections/Profiles'
import { Properties } from './collections/Properties'
import { Projects } from './collections/Projects'
import { Media } from './collections/Media'
import { Investors } from './collections/Investors'
import { Articles } from './collections/Articles'
import { ArticleCategories } from './collections/ArticleCategories'
import { Contacts } from './collections/Contacts'
import { Reports } from './collections/Reports'
import { Packages } from './collections/Packages'
import { PostingPrices } from './collections/PostingPrices'
import { Vouchers } from './collections/Vouchers'
import { Orders } from './collections/Orders'
import { Notifications } from './collections/Notifications'
import { Favorites } from './collections/Favorites'
import { ViewHistory } from './collections/ViewHistory'
import { SpamBlacklist } from './collections/SpamBlacklist'
import { Promotions } from './collections/Promotions'

import { Settings } from './globals/Settings'

import { endpoints } from './endpoints'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

// Làm sạch giá trị env: loại bỏ BOM (U+FEFF), zero-width (U+200B–U+200D) và
// khoảng trắng thừa. Giá trị dán trên Vercel đôi khi dính ký tự ẩn khiến
// URL/bucket bị hỏng (vd bucket "media" thành "﻿media" gây HTTP 400).
const cleanEnv = (value?: string) => (value || '').replace(/[﻿​‌‍]/g, '').trim()

const s3Endpoint = cleanEnv(process.env.S3_ENDPOINT)
const s3Bucket = cleanEnv(process.env.S3_BUCKET) || 'media'
const s3Region = cleanEnv(process.env.S3_REGION) || 'ap-southeast-1'
// Base URL công khai của Supabase Storage. Ưu tiên SUPABASE_URL, nếu thiếu thì
// suy ra từ S3_ENDPOINT bằng cách bỏ hậu tố "/storage/v1/s3".
const supabasePublicBase =
  cleanEnv(process.env.SUPABASE_URL) || s3Endpoint.replace(/\/storage\/v1\/s3\/?$/, '')

export default buildConfig({
  admin: {
    user: Users.slug,
    importMap: {
      baseDir: path.resolve(dirname),
    },
  },
  globals: [Settings],
  endpoints,
  collections: [
    Users,
    Profiles,
    Properties,
    Projects,
    Media,
    Investors,
    Articles,
    ArticleCategories,
    Contacts,
    Reports,
    Packages,
    PostingPrices,
    Vouchers,
    Orders,
    Notifications,
    Favorites,
    ViewHistory,
    SpamBlacklist,
    Promotions,
  ],
  editor: lexicalEditor(),
  secret: process.env.PAYLOAD_SECRET || '',
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  db: postgresAdapter({
    pool: {
      connectionString: process.env.DATABASE_URL || '',
      // Giới hạn pool để không vượt quá server limit (Neon/Supabase free = 15 sessions)
      // Dành ít nhất 3 connection cho Payload Admin, còn lại cho app
      max: 8,
      idleTimeoutMillis: 10000,
      ssl: {
        rejectUnauthorized: false,
      },
    },
  }),
  sharp,
  plugins: [
    s3Storage({
      collections: {
        media: {
          // Serve ảnh trực tiếp từ URL public của Supabase thay vì proxy qua
          // /api/media/file (proxy stream S3 bị lỗi 500 trên Vercel serverless).
          disablePayloadAccessControl: true,
          generateFileURL: ({ filename, prefix }) =>
            `${supabasePublicBase}/storage/v1/object/public/${s3Bucket}/${prefix ? `${prefix}/` : ''}${filename}`,
        },
      },
      bucket: s3Bucket,
      config: {
        endpoint: s3Endpoint,
        region: s3Region,
        credentials: {
          accessKeyId: cleanEnv(process.env.S3_ACCESS_KEY_ID),
          secretAccessKey: cleanEnv(process.env.S3_SECRET_ACCESS_KEY),
        },
        forcePathStyle: true,
      },
    }),
  ],
})
