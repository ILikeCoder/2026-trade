import { Module } from '@nestjs/common';
import { BrokerConfigModule } from '../broker-config/broker-config.module';
import { QuoteController } from './quote.controller';
import { QuoteService } from './quote.service';

@Module({
  imports: [BrokerConfigModule],
  controllers: [QuoteController],
  providers: [QuoteService],
  exports: [QuoteService],
})
export class QuoteModule {}
