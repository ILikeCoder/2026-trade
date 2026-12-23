import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { BrokerConfigController } from './broker-config.controller';
import { BrokerConfigService } from './broker-config.service';
import { BrokerConfigEntity } from './entities/broker-config.entity';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([BrokerConfigEntity])],
  controllers: [BrokerConfigController],
  providers: [BrokerConfigService],
  exports: [BrokerConfigService],
})
export class BrokerConfigModule {}
