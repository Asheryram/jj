import { Module } from '@nestjs/common'
import { NumberNetworkService } from './number-network.service'

@Module({ providers: [NumberNetworkService], exports: [NumberNetworkService] })
export class NumbersModule {}
