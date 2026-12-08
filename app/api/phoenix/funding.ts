import { funding } from '../_lib/funding.js'
import { adapt } from '../_lib/vercel.js'

export default adapt(funding, 'public, s-maxage=3600, stale-while-revalidate=600')
